import { and, count, eq, gte, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import type { Analysis, AnalysisStage, Paper, PaperSource, ReviewProgress } from "@decodoc/shared";
import { newerReviewCard } from "@decodoc/shared";
import { parseCachedAnalysis } from "./analysisCache";
import { EMBEDDING_DIMENSIONS, toVectorLiteral } from "./embedding";
import { getDb, getPool } from "./init-db";
import { normalizeArxivId, normalizeDoi } from "./paperIdentity";
import type { PaperVisibility } from "./paperAccess";
import {
  analyses,
  analysisJobs,
  analysisUsage,
  anonymousSessions,
  papers,
  paperSources,
  passwordResetTokens,
  userBookmarks,
  userNotes,
  userPaperTags,
  userReviewCards,
  users,
} from "./schema";

export { parseCachedAnalysis } from "./analysisCache";

export type StoredPaper = Paper & {
  visibility: PaperVisibility;
  ownerUserId: string | null;
  ownerSessionId: string | null;
};

export type PaperOwnership = {
  visibility: PaperVisibility;
  ownerUserId?: string | null;
  ownerSessionId?: string | null;
  embedding?: number[];
};

const STALE_JOB_MS = 15 * 60 * 1000;


function rowToPaper(row: typeof papers.$inferSelect): Paper {
  return {
    id: row.id,
    title: row.title,
    authors: row.authors,
    abstract: row.abstract,
    year: row.year ?? undefined,
    venue: row.venue ?? undefined,
    arxivId: row.arxivId ?? undefined,
    doi: row.doi ?? undefined,
    url: row.url ?? undefined,
    citationCount: row.citationCount ?? 0,
    createdAt: row.createdAt?.toISOString(),
  };
}

function rowToStoredPaper(row: typeof papers.$inferSelect): StoredPaper {
  return {
    ...rowToPaper(row),
    visibility: row.visibility === "private" ? "private" : "public",
    ownerUserId: row.ownerUserId ?? null,
    ownerSessionId: row.ownerSessionId ?? null,
  };
}

export function toPublicPaper(paper: StoredPaper): Paper {
  return {
    id: paper.id,
    title: paper.title,
    authors: paper.authors,
    abstract: paper.abstract,
    year: paper.year,
    venue: paper.venue,
    arxivId: paper.arxivId,
    doi: paper.doi,
    url: paper.url,
    citationCount: paper.citationCount,
    createdAt: paper.createdAt,
  };
}

export async function upsertPaper(paper: Paper, ownership: PaperOwnership = { visibility: "public" }): Promise<StoredPaper> {
  const db = getDb();
  const visibility = ownership.visibility;
  const embedding = visibility === "private" ? null : ownership.embedding ?? null;
  const values = {
    id: paper.id,
    title: paper.title,
    authors: paper.authors,
    abstract: paper.abstract,
    year: paper.year ?? null,
    venue: paper.venue ?? null,
    arxivId: paper.arxivId ?? null,
    doi: paper.doi ?? null,
    url: paper.url ?? null,
    citationCount: paper.citationCount ?? 0,
    embedding,
    visibility,
    ownerUserId: ownership.ownerUserId ?? null,
    ownerSessionId: ownership.ownerSessionId ?? null,
  };
  const updateSet = {
    title: paper.title,
    authors: paper.authors,
    abstract: paper.abstract,
    year: paper.year ?? null,
    venue: paper.venue ?? null,
    arxivId: paper.arxivId ?? null,
    doi: paper.doi ?? null,
    url: paper.url ?? null,
    citationCount: paper.citationCount ?? 0,
    updatedAt: sql`now()`,
    visibility: sql`CASE WHEN ${papers.visibility} = 'private' THEN ${papers.visibility} ELSE EXCLUDED.visibility END`,
    ownerUserId: sql`CASE WHEN ${papers.visibility} = 'private' THEN ${papers.ownerUserId} ELSE EXCLUDED.owner_user_id END`,
    ownerSessionId: sql`CASE WHEN ${papers.visibility} = 'private' THEN ${papers.ownerSessionId} ELSE EXCLUDED.owner_session_id END`,
    embedding: sql`CASE WHEN ${papers.visibility} = 'private' OR EXCLUDED.visibility = 'private' THEN NULL ELSE COALESCE(EXCLUDED.embedding, ${papers.embedding}) END`,
  };
  await db.insert(papers).values(values).onConflictDoUpdate({
    target: papers.id,
    set: updateSet,
  });
  await syncPaperEmbeddingVector(paper.id);
  const stored = await getPaper(paper.id);
  return stored ?? { ...paper, visibility, ownerUserId: ownership.ownerUserId ?? null, ownerSessionId: ownership.ownerSessionId ?? null };
}

export async function saveAnalysis(analysis: Analysis, options?: { citationsFetchedAt?: Date }): Promise<void> {
  const db = getDb();
  const citationsFetchedAt = options?.citationsFetchedAt ?? null;
  await db
    .insert(analyses)
    .values({ paperId: analysis.paperId, payload: analysis, citationsFetchedAt })
    .onConflictDoUpdate({
      target: analyses.paperId,
      set: {
        payload: analysis,
        createdAt: sql`now()`,
        ...(options?.citationsFetchedAt ? { citationsFetchedAt: options.citationsFetchedAt } : {}),
      },
    });
}

export async function getPaper(lookup: string): Promise<StoredPaper | null> {
  const db = getDb();
  const trimmed = lookup.trim();

  const byId = await db.select().from(papers).where(eq(papers.id, trimmed)).limit(1);
  if (byId[0]) return rowToStoredPaper(byId[0]);

  const arxivBare = normalizeArxivId(trimmed);
  if (arxivBare) {
    const byArxiv = await db
      .select()
      .from(papers)
      .where(or(eq(papers.arxivId, arxivBare), eq(papers.id, `arxiv:${arxivBare}`)))
      .limit(1);
    if (byArxiv[0]) return rowToStoredPaper(byArxiv[0]);
  }

  const doiNorm = normalizeDoi(trimmed);
  if (doiNorm) {
    const byDoi = await db
      .select()
      .from(papers)
      .where(or(eq(papers.doi, doiNorm), eq(papers.id, `doi:${doiNorm}`)))
      .limit(1);
    if (byDoi[0]) return rowToStoredPaper(byDoi[0]);
  }

  return null;
}

let vectorBackfillDone = false;

function errorCodes(error: unknown): string[] {
  const codes: string[] = [];
  const seen = new Set<unknown>();
  let current: unknown = error;
  while (current && typeof current === "object" && !seen.has(current)) {
    seen.add(current);
    const code = (current as { code?: unknown }).code;
    if (typeof code === "string") codes.push(code);
    current = (current as { cause?: unknown }).cause;
  }
  return codes;
}

export function isUniqueViolation(error: unknown): boolean {
  return errorCodes(error).includes("23505");
}

/** Undefined column (42703), undefined type such as halfvec (42704), or undefined function/operator (42883). */
export function isMissingVectorSupport(error: unknown): boolean {
  return errorCodes(error).some((code) => code === "42703" || code === "42704" || code === "42883");
}

async function backfillEmbeddingVectors(): Promise<boolean> {
  if (vectorBackfillDone) return true;
  try {
    // Moves any JSONB-only public embeddings (written before migration 0005, or while the
    // vector column was unavailable) into embedding_vec, and drops the JSONB copy.
    await getPool().query(
      `update papers
       set embedding_vec = embedding::text::vector,
           embedding = null
       where visibility = 'public'
         and jsonb_typeof(embedding) = 'array'
         and jsonb_array_length(embedding) = $1`,
      [EMBEDDING_DIMENSIONS]
    );
    vectorBackfillDone = true;
    return true;
  } catch (error) {
    console.warn("Vector backfill is not ready, using the in-memory index:", error);
    return false;
  }
}

/**
 * Moves a freshly written JSONB embedding into embedding_vec and clears the JSONB copy, so each
 * 3072-float vector is stored once. If the vector column is unavailable the JSONB copy stays and
 * the in-memory similarity fallback keeps working.
 */
export async function syncPaperEmbeddingVector(paperId: string): Promise<void> {
  try {
    await getPool().query(
      `update papers
       set embedding_vec = case
             when visibility = 'private' then null
             when embedding is null then embedding_vec
             when jsonb_typeof(embedding) = 'array' and jsonb_array_length(embedding) = $2 then embedding::text::vector
             else null
           end,
           embedding = case
             when visibility <> 'private' and jsonb_typeof(embedding) = 'array' and jsonb_array_length(embedding) = $2 then null
             else embedding
           end
       where id = $1`,
      [paperId, EMBEDDING_DIMENSIONS]
    );
  } catch (error) {
    vectorBackfillDone = false;
    if (isMissingVectorSupport(error)) {
      console.warn("Embedding vector column is not ready yet.");
      return;
    }
    throw error;
  }
}

type VectorSearchRow = {
  id: string;
  title: string;
  authors: string[] | null;
  abstract: string;
  year: number | null;
  venue: string | null;
  arxiv_id: string | null;
  doi: string | null;
  url: string | null;
  citation_count: number | null;
  created_at: Date | null;
  score: number | string;
};

// Search through the halfvec(3072) HNSW index from migration 0005. Older pgvector builds without
// halfvec fall back to an exact scan over vector(3072).
let halfvecSearchSupported = true;

const HALFVEC_DISTANCE = "embedding_vec::halfvec(3072) <=> $1::halfvec(3072)";
const VECTOR_DISTANCE = "embedding_vec <=> $1::vector";

function vectorSearchSql(distance: string): string {
  return `select id, title, authors, abstract, year, venue, arxiv_id, doi, url, citation_count, created_at,
                 1 - (${distance}) as score
          from papers
          where visibility = 'public'
            and embedding_vec is not null
            and ($2::text is null or id <> $2)
          order by ${distance}
          limit $3`;
}

export async function searchPublicByVector(
  embedding: number[],
  limit: number,
  excludeId?: string
): Promise<Array<Paper & { score: number }> | null> {
  const literal = toVectorLiteral(embedding);
  if (!literal) return null;
  if (!(await backfillEmbeddingVectors())) return null;

  const params = [literal, excludeId ?? null, Math.min(Math.max(limit, 1), 24)];
  try {
    let result;
    if (halfvecSearchSupported) {
      try {
        result = await getPool().query<VectorSearchRow>(vectorSearchSql(HALFVEC_DISTANCE), params);
      } catch (error) {
        if (!isMissingVectorSupport(error)) throw error;
        halfvecSearchSupported = false;
        console.warn("halfvec is not supported by this pgvector build; using exact vector search.");
      }
    }
    result ??= await getPool().query<VectorSearchRow>(vectorSearchSql(VECTOR_DISTANCE), params);
    return result.rows.map((row) => ({
      id: row.id,
      title: row.title,
      authors: Array.isArray(row.authors) ? row.authors : [],
      abstract: row.abstract,
      year: row.year ?? undefined,
      venue: row.venue ?? undefined,
      arxivId: row.arxiv_id ?? undefined,
      doi: row.doi ?? undefined,
      url: row.url ?? undefined,
      citationCount: row.citation_count ?? 0,
      createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : undefined,
      score: Number(row.score),
    }));
  } catch (error) {
    console.warn("Vector search failed, using the in-memory index:", error);
    return null;
  }
}

/** pgvector prints vectors as "[1,2,3]", which is valid JSON. */
export function parseVectorText(value: unknown): number[] | null {
  if (typeof value !== "string") return null;
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed) && parsed.every((item) => typeof item === "number") ? (parsed as number[]) : null;
  } catch {
    return null;
  }
}

export async function getPaperEmbedding(paperId: string): Promise<number[] | null> {
  try {
    const result = await getPool().query<{ embedding: unknown; vec: string | null }>(
      "select embedding, embedding_vec::text as vec from papers where id = $1 limit 1",
      [paperId]
    );
    const row = result.rows[0];
    if (!row) return null;
    if (Array.isArray(row.embedding)) return row.embedding as number[];
    return parseVectorText(row.vec);
  } catch (error) {
    if (!isMissingVectorSupport(error)) throw error;
  }
  const rows = await getDb()
    .select({ embedding: papers.embedding })
    .from(papers)
    .where(eq(papers.id, paperId))
    .limit(1);
  const embedding = rows[0]?.embedding;
  return Array.isArray(embedding) ? (embedding as number[]) : null;
}

export async function getAnalysisRecord(
  paperId: string
): Promise<{ analysis: Analysis; citationsFetchedAt: Date | null } | null> {
  const db = getDb();
  const rows = await db.select().from(analyses).where(eq(analyses.paperId, paperId)).limit(1);
  if (!rows[0]) return null;
  const analysis = parseCachedAnalysis(rows[0].payload);
  if (!analysis) return null;
  return { analysis, citationsFetchedAt: rows[0].citationsFetchedAt ?? null };
}

export async function getAnalysis(paperId: string): Promise<Analysis | null> {
  const record = await getAnalysisRecord(paperId);
  return record?.analysis ?? null;
}

/** In-memory fallback source for similarity search when vector search is unavailable. */
export async function listPublicEmbeddedPapers(): Promise<Array<Paper & { embedding: number[] }>> {
  let rows: Array<typeof papers.$inferSelect & { vec?: string | null }>;
  try {
    const result = await getDb()
      .select({ paper: papers, vec: sql<string | null>`${sql.raw("embedding_vec")}::text` })
      .from(papers)
      .where(
        and(eq(papers.visibility, "public"), or(isNotNull(papers.embedding), sql`${sql.raw("embedding_vec")} is not null`))
      );
    rows = result.map((r) => ({ ...r.paper, vec: r.vec }));
  } catch (error) {
    if (!isMissingVectorSupport(error)) throw error;
    rows = await getDb()
      .select()
      .from(papers)
      .where(and(eq(papers.visibility, "public"), isNotNull(papers.embedding)));
  }
  return rows.flatMap((row) => {
    const embedding = Array.isArray(row.embedding) ? (row.embedding as number[]) : parseVectorText(row.vec);
    return embedding ? [{ ...rowToPaper(row), embedding }] : [];
  });
}

// --- Users ---

export async function upsertUser(authProviderId: string, email?: string | null, displayName?: string | null) {
  const db = getDb();
  const [user] = await db
    .insert(users)
    .values({
      authProviderId,
      email: email ?? null,
      displayName: displayName ?? null,
    })
    .onConflictDoUpdate({
      target: users.authProviderId,
      set: {
        email: email ?? null,
        displayName: displayName ?? null,
      },
    })
    .returning();
  return user;
}

export async function getUserByAuthProviderId(authProviderId: string) {
  const db = getDb();
  const rows = await db.select().from(users).where(eq(users.authProviderId, authProviderId)).limit(1);
  return rows[0] ?? null;
}

export function emailAuthProviderId(email: string) {
  return `email:${email.trim().toLowerCase()}`;
}

export async function getUserByEmail(email: string) {
  return getUserByAuthProviderId(emailAuthProviderId(email));
}

export async function getUserById(id: string) {
  const db = getDb();
  const rows = await db.select().from(users).where(eq(users.id, id)).limit(1);
  return rows[0] ?? null;
}

export async function createEmailUser(
  email: string,
  passwordHash: string,
  displayName?: string | null
) {
  const db = getDb();
  const normalized = email.trim().toLowerCase();
  const [user] = await db
    .insert(users)
    .values({
      authProviderId: emailAuthProviderId(normalized),
      email: normalized,
      displayName: displayName?.trim() || null,
      passwordHash,
    })
    .returning();
  return user;
}

export async function findUserByEmailAddress(email: string) {
  const normalized = email.trim().toLowerCase();
  const rows = await getDb()
    .select()
    .from(users)
    .where(sql`lower(${users.email}) = ${normalized}`)
    .limit(1);
  return rows[0] ?? null;
}

export async function upsertGoogleUser(sub: string, email: string, displayName: string | null) {
  const db = getDb();
  const normalized = email.trim().toLowerCase();
  const providerId = `google:${sub}`;
  const byGoogle = await db
    .select()
    .from(users)
    .where(or(eq(users.googleSub, sub), eq(users.authProviderId, providerId)))
    .limit(1);

  if (byGoogle[0]) {
    const [user] = await db
      .update(users)
      .set({
        email: normalized,
        displayName: byGoogle[0].displayName ?? displayName,
        googleSub: sub,
      })
      .where(eq(users.id, byGoogle[0].id))
      .returning();
    return user;
  }

  const byEmail = await findUserByEmailAddress(normalized);
  if (byEmail) {
    const [user] = await db
      .update(users)
      .set({
        googleSub: sub,
        displayName: byEmail.displayName ?? displayName,
      })
      .where(eq(users.id, byEmail.id))
      .returning();
    return user;
  }

  const [user] = await db
    .insert(users)
    .values({
      authProviderId: providerId,
      email: normalized,
      displayName,
      googleSub: sub,
    })
    .returning();
  return user;
}

// --- Anonymous sessions ---

const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // DB cleanup horizon

export async function createAnonymousSession() {
  const db = getDb();
  const id = crypto.randomUUID();
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
  const [session] = await db
    .insert(anonymousSessions)
    .values({ id, analysisCount: 0, expiresAt })
    .returning();
  return session;
}

export async function getAnonymousSession(sessionId: string) {
  const db = getDb();
  const rows = await db
    .select()
    .from(anonymousSessions)
    .where(eq(anonymousSessions.id, sessionId))
    .limit(1);
  const session = rows[0];
  if (!session) return null;
  if (session.expiresAt < new Date()) return null;
  return session;
}

/**
 * Moves private papers and jobs created by an anonymous session onto an account,
 * so they stay readable after the session cookie expires or on another device.
 */
export async function claimAnonymousOwnership(sessionId: string, userId: string): Promise<void> {
  await getDb().transaction(async (tx) => {
    await tx
      .update(papers)
      .set({ ownerUserId: userId, ownerSessionId: null, updatedAt: sql`now()` })
      .where(and(eq(papers.ownerSessionId, sessionId), isNull(papers.ownerUserId)));
    await tx
      .update(analysisJobs)
      .set({ ownerUserId: userId, ownerSessionId: null })
      .where(and(eq(analysisJobs.ownerSessionId, sessionId), isNull(analysisJobs.ownerUserId)));
  });
}

/** Deletes expired anonymous sessions and expired or used password reset tokens. */
export async function pruneExpiredRecords(): Promise<{ sessions: number; resetTokens: number }> {
  const pool = getPool();
  const sessions = await pool.query("delete from anonymous_sessions where expires_at < now()");
  const resetTokens = await pool.query(
    "delete from password_reset_tokens where expires_at < now() or used_at is not null"
  );
  return { sessions: sessions.rowCount ?? 0, resetTokens: resetTokens.rowCount ?? 0 };
}

// --- Usage tracking ---

export async function recordAnalysisUsage(params: {
  userId?: string | null;
  sessionId?: string | null;
  paperId: string;
  wasCacheHit: boolean;
}) {
  const db = getDb();
  await db.insert(analysisUsage).values({
    userId: params.userId ?? null,
    sessionId: params.sessionId ?? null,
    paperId: params.paperId,
    wasCacheHit: params.wasCacheHit,
  });
}

export async function countAnonymousUsage(sessionId: string): Promise<number> {
  const db = getDb();
  const rows = await db
    .select({ total: count() })
    .from(analysisUsage)
    .where(
      and(
        eq(analysisUsage.sessionId, sessionId),
        eq(analysisUsage.wasCacheHit, false)
      )
    );
  return Number(rows[0]?.total ?? 0);
}

export async function countDailyUserUsage(userId: string): Promise<number> {
  const db = getDb();
  const startOfDay = new Date();
  startOfDay.setUTCHours(0, 0, 0, 0);
  const rows = await db
    .select({ total: count() })
    .from(analysisUsage)
    .where(
      and(
        eq(analysisUsage.userId, userId),
        eq(analysisUsage.wasCacheHit, false),
        gte(analysisUsage.createdAt, startOfDay)
      )
    );
  return Number(rows[0]?.total ?? 0);
}

export async function reserveAnalysisUsage(params: {
  userId?: string | null;
  sessionId?: string | null;
  paperId: string;
  limit: number;
}): Promise<{ ok: true; id: string } | { ok: false; used: number }> {
  const db = getDb();
  const lockKey = params.userId ? `user:${params.userId}` : `session:${params.sessionId ?? "none"}`;
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${lockKey})::bigint)`);
    const startOfDay = new Date();
    startOfDay.setUTCHours(0, 0, 0, 0);
    const rows = params.userId
      ? await tx
          .select({ total: count() })
          .from(analysisUsage)
          .where(
            and(
              eq(analysisUsage.userId, params.userId),
              eq(analysisUsage.wasCacheHit, false),
              gte(analysisUsage.createdAt, startOfDay)
            )
          )
      : await tx
          .select({ total: count() })
          .from(analysisUsage)
          .where(and(eq(analysisUsage.sessionId, params.sessionId ?? ""), eq(analysisUsage.wasCacheHit, false)));
    const used = Number(rows[0]?.total ?? 0);
    if (used >= params.limit) return { ok: false, used };
    const [row] = await tx
      .insert(analysisUsage)
      .values({
        userId: params.userId ?? null,
        sessionId: params.userId ? null : params.sessionId ?? null,
        paperId: params.paperId,
        wasCacheHit: false,
      })
      .returning({ id: analysisUsage.id });
    if (!row) return { ok: false, used };
    return { ok: true, id: row.id };
  });
}

export async function releaseAnalysisUsage(id: string): Promise<void> {
  await getDb().delete(analysisUsage).where(eq(analysisUsage.id, id));
}

export async function claimAnalysisJob(
  paperId: string,
  owner: { userId: string | null; sessionId: string | null }
): Promise<{ id: string; shouldRun: boolean }> {
  const db = getDb();
  const active = await db
    .select()
    .from(analysisJobs)
    .where(and(eq(analysisJobs.paperId, paperId), or(eq(analysisJobs.status, "queued"), eq(analysisJobs.status, "running"))))
    .limit(1);

  if (active[0]) {
    const touched = active[0].updatedAt?.getTime() ?? active[0].createdAt.getTime();
    if (Date.now() - touched < STALE_JOB_MS) {
      return { id: active[0].id, shouldRun: false };
    }
    await db
      .update(analysisJobs)
      .set({ status: "failed", error: "The previous analysis timed out.", updatedAt: new Date() })
      .where(eq(analysisJobs.id, active[0].id));
  }

  try {
    const [row] = await db
      .insert(analysisJobs)
      .values({
        paperId,
        status: "running",
        ownerUserId: owner.userId,
        ownerSessionId: owner.sessionId,
      })
      .returning();
    if (!row) throw new Error("Could not create an analysis job.");
    return { id: row.id, shouldRun: true };
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
    const again = await db
      .select()
      .from(analysisJobs)
      .where(and(eq(analysisJobs.paperId, paperId), or(eq(analysisJobs.status, "queued"), eq(analysisJobs.status, "running"))))
      .limit(1);
    if (!again[0]) throw error;
    return { id: again[0].id, shouldRun: false };
  }
}

export async function findReusableReservation(params: {
  paperId: string;
  userId?: string | null;
  sessionId?: string | null;
  since: Date;
}): Promise<string | null> {
  const since = new Date(params.since.getTime() - 60_000);
  const rows = await getDb()
    .select({ id: analysisUsage.id })
    .from(analysisUsage)
    .where(
      and(
        eq(analysisUsage.paperId, params.paperId),
        eq(analysisUsage.wasCacheHit, false),
        gte(analysisUsage.createdAt, since),
        params.userId
          ? eq(analysisUsage.userId, params.userId)
          : eq(analysisUsage.sessionId, params.sessionId ?? "")
      )
    )
    .orderBy(sql`${analysisUsage.createdAt} desc`)
    .limit(1);
  return rows[0]?.id ?? null;
}

export async function failStaleAnalysisJobs(): Promise<void> {
  await getPool().query(
    `update analysis_jobs
     set status = 'failed', error = 'The previous analysis timed out.', updated_at = now()
     where status in ('queued', 'running')
       and updated_at < now() - interval '24 hours'`
  );
}

export async function listResumableJobIds(): Promise<string[]> {
  const result = await getPool().query<{ id: string }>(
    `select id from analysis_jobs
     where status = 'queued'
        or (status = 'running' and updated_at < now() - interval '90 seconds')
     order by created_at asc
     limit 8`
  );
  return result.rows.map((row) => row.id);
}

export type ResumableJob = {
  id: string;
  paperId: string;
  ownerUserId: string | null;
  ownerSessionId: string | null;
  createdAt: Date;
};

export async function claimJobForResume(jobId: string): Promise<ResumableJob | null> {
  const result = await getPool().query<{
    id: string;
    paper_id: string;
    owner_user_id: string | null;
    owner_session_id: string | null;
    created_at: Date;
  }>(
    `update analysis_jobs
     set status = 'running', error = null, updated_at = now()
     where id = $1
       and (
         status = 'queued'
         or (status = 'running' and updated_at < now() - interval '90 seconds')
       )
     returning id, paper_id, owner_user_id, owner_session_id, created_at`,
    [jobId]
  );
  const row = result.rows[0];
  if (!row) return null;
  return {
    id: row.id,
    paperId: row.paper_id,
    ownerUserId: row.owner_user_id,
    ownerSessionId: row.owner_session_id,
    createdAt: row.created_at instanceof Date ? row.created_at : new Date(row.created_at),
  };
}

export async function touchAnalysisJob(id: string): Promise<void> {
  await getPool().query(
    `update analysis_jobs set updated_at = now() where id = $1 and status in ('queued', 'running')`,
    [id]
  );
}

export async function markAnalysisJob(
  id: string,
  status: "queued" | "running" | "done" | "failed",
  error?: string | null
) {
  await getDb()
    .update(analysisJobs)
    .set({
      status,
      error: error ?? null,
      updatedAt: new Date(),
      // A finished job has no current step; a (re)queued one starts over.
      ...(status === "done" || status === "failed" ? { stage: null } : status === "queued" ? { stage: "queued" } : {}),
    })
    .where(eq(analysisJobs.id, id));
}

/** Records the step a running job is on. Also counts as a heartbeat. */
export async function setAnalysisJobStage(id: string, stage: AnalysisStage): Promise<void> {
  await getDb()
    .update(analysisJobs)
    .set({ stage, updatedAt: new Date() })
    .where(and(eq(analysisJobs.id, id), inArray(analysisJobs.status, ["queued", "running"])));
}

export async function getAnalysisJob(id: string) {
  const rows = await getDb().select().from(analysisJobs).where(eq(analysisJobs.id, id)).limit(1);
  return rows[0] ?? null;
}

// --- Bookmarks ---

export async function getUserBookmarks(userId: string): Promise<Paper[]> {
  const db = getDb();
  const rows = await db
    .select({ paper: papers })
    .from(userBookmarks)
    .innerJoin(papers, eq(userBookmarks.paperId, papers.id))
    .where(eq(userBookmarks.userId, userId))
    .orderBy(sql`${userBookmarks.createdAt} desc`);
  return rows.map((r) => rowToPaper(r.paper));
}

export async function isBookmarked(userId: string, paperId: string): Promise<boolean> {
  const db = getDb();
  const rows = await db
    .select()
    .from(userBookmarks)
    .where(and(eq(userBookmarks.userId, userId), eq(userBookmarks.paperId, paperId)))
    .limit(1);
  return rows.length > 0;
}

export async function addBookmark(userId: string, paperId: string): Promise<void> {
  const db = getDb();
  await db
    .insert(userBookmarks)
    .values({ userId, paperId })
    .onConflictDoNothing();
}

export async function removeBookmark(userId: string, paperId: string): Promise<void> {
  const db = getDb();
  await db
    .delete(userBookmarks)
    .where(and(eq(userBookmarks.userId, userId), eq(userBookmarks.paperId, paperId)));
}

export async function syncBookmarks(userId: string, paperIds: string[]): Promise<Paper[]> {
  const db = getDb();
  const unique = [...new Set(paperIds)].slice(0, 200);
  if (unique.length === 0) return getUserBookmarks(userId);
  const rows = await db.select().from(papers).where(inArray(papers.id, unique));
  const allowed = rows.filter((row) => row.visibility !== "private" || row.ownerUserId === userId);
  if (allowed.length > 0) {
    await db
      .insert(userBookmarks)
      .values(allowed.map((row) => ({ userId, paperId: row.id })))
      .onConflictDoNothing();
  }
  return getUserBookmarks(userId);
}

export async function createPasswordResetToken(userId: string, tokenHash: string, expiresAt: Date): Promise<void> {
  const db = getDb();
  await db
    .delete(passwordResetTokens)
    .where(and(eq(passwordResetTokens.userId, userId), isNull(passwordResetTokens.usedAt)));
  await db.insert(passwordResetTokens).values({ userId, tokenHash, expiresAt });
}

export async function findPasswordResetToken(tokenHash: string) {
  const rows = await getDb()
    .select()
    .from(passwordResetTokens)
    .where(eq(passwordResetTokens.tokenHash, tokenHash))
    .limit(1);
  return rows[0] ?? null;
}

/**
 * Marks the token used and sets the new password in one transaction.
 * Returns the updated user, or null when the token was already consumed.
 */
export async function consumePasswordResetToken(tokenId: string, userId: string, passwordHash: string) {
  return getDb().transaction(async (tx) => {
    const claimed = await tx
      .update(passwordResetTokens)
      .set({ usedAt: new Date() })
      .where(and(eq(passwordResetTokens.id, tokenId), isNull(passwordResetTokens.usedAt)))
      .returning({ id: passwordResetTokens.id });
    if (claimed.length === 0) return null;
    const [user] = await tx.update(users).set({ passwordHash }).where(eq(users.id, userId)).returning();
    await tx.delete(passwordResetTokens).where(eq(passwordResetTokens.userId, userId));
    return user ?? null;
  });
}

// --- Study sync: review cards and notes ---

/** A client review card. The server only relies on these fields; the rest is stored as sent. */
export type SyncedReviewCard = ReviewProgress & { id: string; paperId: string } & Record<string, unknown>;

function reviewedAtDate(card: SyncedReviewCard): Date | null {
  if (!card.lastReviewedAt) return null;
  const date = new Date(card.lastReviewedAt);
  return Number.isNaN(date.getTime()) ? null : date;
}

export async function getUserReviewCards(userId: string): Promise<SyncedReviewCard[]> {
  const rows = await getDb()
    .select({ card: userReviewCards.card })
    .from(userReviewCards)
    .where(eq(userReviewCards.userId, userId));
  return rows.map((row) => row.card as SyncedReviewCard);
}

/**
 * Merges cards from a device into the account. For each card id the newer copy wins (see
 * newerReviewCard), so a stale device can never roll back progress made elsewhere.
 * Returns the account's full deck after the merge.
 */
export async function mergeUserReviewCards(userId: string, incoming: SyncedReviewCard[]): Promise<SyncedReviewCard[]> {
  if (incoming.length > 0) {
    await getDb().transaction(async (tx) => {
      const ids = [...new Set(incoming.map((card) => card.id))];
      const existingRows = await tx
        .select({ cardId: userReviewCards.cardId, card: userReviewCards.card })
        .from(userReviewCards)
        .where(and(eq(userReviewCards.userId, userId), inArray(userReviewCards.cardId, ids)));
      const winners = new Map(existingRows.map((row) => [row.cardId, row.card as SyncedReviewCard]));
      const changed = new Map<string, SyncedReviewCard>();
      for (const card of incoming) {
        const current = winners.get(card.id);
        const winner = current ? newerReviewCard(current, card) : card;
        if (winner !== current) {
          winners.set(card.id, winner);
          changed.set(card.id, winner);
        }
      }
      for (const card of changed.values()) {
        const values = {
          userId,
          cardId: card.id,
          paperId: card.paperId,
          card,
          reps: Math.max(0, Math.floor(Number(card.reps) || 0)),
          lastReviewedAt: reviewedAtDate(card),
          updatedAt: new Date(),
        };
        await tx
          .insert(userReviewCards)
          .values(values)
          .onConflictDoUpdate({
            target: [userReviewCards.userId, userReviewCards.cardId],
            set: { paperId: values.paperId, card, reps: values.reps, lastReviewedAt: values.lastReviewedAt, updatedAt: values.updatedAt },
          });
      }
    });
  }
  return getUserReviewCards(userId);
}

export async function deleteUserReviewCardsForPaper(userId: string, paperId: string): Promise<number> {
  const deleted = await getDb()
    .delete(userReviewCards)
    .where(and(eq(userReviewCards.userId, userId), eq(userReviewCards.paperId, paperId)))
    .returning({ cardId: userReviewCards.cardId });
  return deleted.length;
}

export async function getUserNotes(userId: string): Promise<Record<string, string>> {
  const rows = await getDb()
    .select({ paperId: userNotes.paperId, note: userNotes.note })
    .from(userNotes)
    .where(eq(userNotes.userId, userId));
  return Object.fromEntries(rows.map((row) => [row.paperId, row.note]));
}

/** Saves a note; an empty note deletes it. */
export async function saveUserNote(userId: string, paperId: string, note: string): Promise<void> {
  const db = getDb();
  if (!note.trim()) {
    await db.delete(userNotes).where(and(eq(userNotes.userId, userId), eq(userNotes.paperId, paperId)));
    return;
  }
  await db
    .insert(userNotes)
    .values({ userId, paperId, note, updatedAt: new Date() })
    .onConflictDoUpdate({
      target: [userNotes.userId, userNotes.paperId],
      set: { note, updatedAt: new Date() },
    });
}

// --- Paper sources (text the analysis was generated from) ---

export async function savePaperSource(paperId: string, source: PaperSource): Promise<void> {
  const values = { kind: source.kind, pages: source.pages, pdfUrl: source.pdfUrl ?? null };
  await getDb()
    .insert(paperSources)
    .values({ paperId, ...values })
    .onConflictDoUpdate({ target: paperSources.paperId, set: { ...values, createdAt: new Date() } });
}

export async function getPaperSource(paperId: string): Promise<PaperSource | null> {
  const rows = await getDb().select().from(paperSources).where(eq(paperSources.paperId, paperId)).limit(1);
  const row = rows[0];
  if (!row || !Array.isArray(row.pages)) return null;
  return {
    kind: row.kind === "pdf" ? "pdf" : "abstract",
    pages: row.pages,
    ...(row.pdfUrl ? { pdfUrl: row.pdfUrl } : {}),
  };
}

// --- Tags (collections) ---

export async function getUserTags(userId: string): Promise<Record<string, string[]>> {
  const rows = await getDb()
    .select({ paperId: userPaperTags.paperId, tags: userPaperTags.tags })
    .from(userPaperTags)
    .where(eq(userPaperTags.userId, userId));
  return Object.fromEntries(rows.filter((row) => row.tags.length).map((row) => [row.paperId, row.tags]));
}

/** Replaces a paper's tags; an empty list removes the row. */
export async function saveUserTags(userId: string, paperId: string, tags: string[]): Promise<void> {
  const db = getDb();
  if (!tags.length) {
    await db.delete(userPaperTags).where(and(eq(userPaperTags.userId, userId), eq(userPaperTags.paperId, paperId)));
    return;
  }
  await db
    .insert(userPaperTags)
    .values({ userId, paperId, tags, updatedAt: new Date() })
    .onConflictDoUpdate({
      target: [userPaperTags.userId, userPaperTags.paperId],
      set: { tags, updatedAt: new Date() },
    });
}
