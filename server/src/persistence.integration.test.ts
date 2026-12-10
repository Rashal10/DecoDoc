import type { Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "./app";
import {
  claimAnonymousOwnership,
  claimJobForResume,
  createAnonymousSession,
  findReusableReservation,
  getPaper,
  getPaperEmbedding,
  reserveAnalysisUsage,
  searchPublicByVector,
  upsertPaper,
} from "./db";
import { EMBEDDING_DIMENSIONS } from "./embedding";
import { closeDatabase, getPool, initDatabase } from "./init-db";

const runIntegration = process.env.CI === "true" || process.env.RUN_DB_INTEGRATION === "1";

describe.skipIf(!runIntegration)("postgres persistence", () => {
  let server: Server | undefined;
  let base = "";
  const sessionIds: string[] = [];

  beforeAll(async () => {
    await initDatabase();
    const app = createApp();
    server = await new Promise<Server>((resolve) => {
      const instance = app.listen(0, "127.0.0.1", () => resolve(instance));
    });
    const address = server.address();
    const port = typeof address === "object" && address ? address.port : 0;
    base = `http://127.0.0.1:${port}`;
  }, 30_000);

  afterAll(async () => {
    if (server) {
      await new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      });
    }
    try {
      const pool = getPool();
      await pool.query("delete from analysis_usage where paper_id like 'itest-%'");
      await pool.query("delete from analysis_jobs where paper_id like 'itest-%'");
      await pool.query("delete from papers where id like 'itest-%'");
      if (sessionIds.length > 0) {
        await pool.query("delete from anonymous_sessions where id = any($1::uuid[])", [sessionIds]);
      }
      await pool.query("delete from users where email like 'itest-%@example.com'");
    } catch (error) {
      console.warn("Integration cleanup skipped:", error);
    }
    await closeDatabase();
  });

  it("reports a live database and hides a private paper from other readers", async () => {
    const health = await fetch(`${base}/api/health`);
    expect(health.status).toBe(200);
    await expect(health.json()).resolves.toMatchObject({ ok: true, database: true });

    const session = await createAnonymousSession();
    if (!session) throw new Error("Session was not created.");
    sessionIds.push(session.id);
    await upsertPaper(
      {
        id: "itest-private",
        title: "Private integration paper",
        authors: ["Ada"],
        abstract: "This abstract stays with the owner session.",
        venue: "Uploaded PDF",
      },
      { visibility: "private", ownerSessionId: session.id }
    );

    const stranger = await fetch(`${base}/api/paper/itest-private`);
    expect(stranger.status).toBe(404);

    const owner = await fetch(`${base}/api/paper/itest-private`, {
      headers: { cookie: `decodoc_sid=${session.id}` },
    });
    expect(owner.status).toBe(200);
    const body = (await owner.json()) as { paper?: { id?: string } };
    expect(body.paper?.id).toBe("itest-private");
  });

  it("registers an email account", async () => {
    const email = `itest-${Date.now()}@example.com`;
    const response = await fetch(`${base}/api/auth/register`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "http://localhost:5173",
      },
      body: JSON.stringify({ email, password: "test-password-1", displayName: "Integration" }),
    });
    expect(response.status).toBe(201);
    const body = (await response.json()) as { email?: string };
    expect(body.email).toBe(email);
  });

  it("hands an anonymous private paper to the account created from that session", async () => {
    const session = await createAnonymousSession();
    if (!session) throw new Error("Session was not created.");
    sessionIds.push(session.id);
    await upsertPaper(
      {
        id: "itest-claim",
        title: "Claimed private paper",
        authors: ["Ada"],
        abstract: "Uploaded before the visitor made an account.",
        venue: "Uploaded PDF",
      },
      { visibility: "private", ownerSessionId: session.id }
    );
    await getPool().query(
      `insert into analysis_jobs (paper_id, status, owner_session_id) values ('itest-claim', 'done', $1)`,
      [session.id]
    );

    const email = `itest-claim-${Date.now()}@example.com`;
    const register = await fetch(`${base}/api/auth/register`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "http://localhost:5173",
        cookie: `decodoc_sid=${session.id}`,
      },
      body: JSON.stringify({ email, password: "test-password-1" }),
    });
    expect(register.status).toBe(201);
    const authCookie = (register.headers.get("set-cookie") ?? "").match(/decodoc_auth=[^;]+/)?.[0];
    expect(authCookie).toBeTruthy();

    // Signed in, without the anonymous session cookie (another device, or after it expires).
    const owner = await fetch(`${base}/api/paper/itest-claim`, { headers: { cookie: authCookie ?? "" } });
    expect(owner.status).toBe(200);

    const stored = await getPaper("itest-claim");
    expect(stored?.ownerSessionId).toBeNull();
    expect(stored?.ownerUserId).toBeTruthy();
    const job = await getPool().query<{ owner_user_id: string | null; owner_session_id: string | null }>(
      `select owner_user_id, owner_session_id from analysis_jobs where paper_id = 'itest-claim'`
    );
    expect(job.rows[0]).toEqual({ owner_user_id: stored?.ownerUserId, owner_session_id: null });

    // Claiming again (e.g. a second login) leaves another account's papers alone.
    await claimAnonymousOwnership(session.id, "00000000-0000-4000-8000-000000000000");
    expect((await getPaper("itest-claim"))?.ownerUserId).toBe(stored?.ownerUserId);
  });

  it("does not create sessions for health checks", async () => {
    const before = await getPool().query<{ n: string }>("select count(*) as n from anonymous_sessions");
    const health = await fetch(`${base}/api/health`);
    expect(health.headers.get("set-cookie")).toBeNull();
    const after = await getPool().query<{ n: string }>("select count(*) as n from anonymous_sessions");
    expect(after.rows[0]?.n).toBe(before.rows[0]?.n);
  });

  it("syncs review cards by newest review and stores notes per account", async () => {
    const email = `itest-study-${Date.now()}@example.com`;
    const register = await fetch(`${base}/api/auth/register`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: "http://localhost:5173" },
      body: JSON.stringify({ email, password: "test-password-1" }),
    });
    expect(register.status).toBe(201);
    const cookie = (register.headers.get("set-cookie") ?? "").match(/decodoc_auth=[^;]+/)?.[0] ?? "";
    const headers = { "content-type": "application/json", origin: "http://localhost:5173", cookie };
    const card = (reps: number, lastReviewedAt?: string) => ({
      id: "itest-study::abc",
      paperId: "itest-study",
      paperTitle: "Study paper",
      front: "Q",
      back: "A",
      ease: 2.5,
      interval: 1,
      reps,
      lapses: 0,
      due: "2026-01-02T00:00:00.000Z",
      addedAt: "2026-01-01T00:00:00.000Z",
      ...(lastReviewedAt ? { lastReviewedAt } : {}),
    });

    const sync = (cards: unknown[]) =>
      fetch(`${base}/api/review/cards/sync`, { method: "POST", headers, body: JSON.stringify({ cards }) });
    await sync([card(3, "2026-02-01T00:00:00.000Z")]);
    const stale = await sync([card(9, "2026-01-01T00:00:00.000Z")]);
    const body = (await stale.json()) as { cards: Array<{ reps: number }> };
    expect(body.cards).toHaveLength(1);
    expect(body.cards[0]?.reps).toBe(3);

    const removed = await fetch(`${base}/api/review/paper/itest-study`, { method: "DELETE", headers });
    await expect(removed.json()).resolves.toEqual({ removed: 1 });

    expect((await fetch(`${base}/api/review/cards`)).status).toBe(401);

    await upsertPaper({ id: "itest-study", title: "Study paper", authors: ["Ada"], abstract: "Notes target.", venue: "Test" });
    const saved = await fetch(`${base}/api/library/notes/itest-study`, {
      method: "PUT",
      headers,
      body: JSON.stringify({ note: "Remember the ablation." }),
    });
    expect(saved.status).toBe(200);
    const notes = await fetch(`${base}/api/library/notes`, { headers });
    await expect(notes.json()).resolves.toEqual({ notes: { "itest-study": "Remember the ablation." } });
  });

  it("stops an anonymous session at three reserved analyses", async () => {
    const session = await createAnonymousSession();
    if (!session) throw new Error("Session was not created.");
    sessionIds.push(session.id);
    await upsertPaper(
      {
        id: "itest-quota",
        title: "Quota paper",
        authors: ["Ada"],
        abstract: "Used only to reserve analysis quota rows.",
        venue: "User provided",
      },
      { visibility: "private", ownerSessionId: session.id }
    );

    for (let attempt = 0; attempt < 3; attempt += 1) {
      const reserved = await reserveAnalysisUsage({
        sessionId: session.id,
        paperId: "itest-quota",
        limit: 3,
      });
      expect(reserved.ok).toBe(true);
    }
    const blocked = await reserveAnalysisUsage({
      sessionId: session.id,
      paperId: "itest-quota",
      limit: 3,
    });
    expect(blocked.ok).toBe(false);
  });

  it("orders public papers by vector distance and keeps private papers out", async () => {
    const near = Array.from({ length: EMBEDDING_DIMENSIONS }, (_, index) => (index === 0 ? 1 : 0));
    const far = Array.from({ length: EMBEDDING_DIMENSIONS }, (_, index) => (index === 1 ? 1 : 0));
    const short = [1, 0, 0];
    await upsertPaper(
      {
        id: "itest-near",
        title: "Near paper",
        authors: ["Ada"],
        abstract: "Closest public vector.",
        venue: "Test",
      },
      { visibility: "public", embedding: near }
    );
    await upsertPaper(
      {
        id: "itest-far",
        title: "Far paper",
        authors: ["Ada"],
        abstract: "A different public vector.",
        venue: "Test",
      },
      { visibility: "public", embedding: far }
    );
    await upsertPaper(
      {
        id: "itest-short",
        title: "Short paper",
        authors: ["Ada"],
        abstract: "This embedding is the wrong width.",
        venue: "Test",
      },
      { visibility: "public", embedding: short }
    );
    const session = await createAnonymousSession();
    if (!session) throw new Error("Session was not created.");
    sessionIds.push(session.id);
    await upsertPaper(
      {
        id: "itest-hidden",
        title: "Hidden paper",
        authors: ["Ada"],
        abstract: "Private papers are not searchable.",
        venue: "Uploaded PDF",
      },
      { visibility: "private", ownerSessionId: session.id, embedding: near }
    );

    const ranked = await searchPublicByVector(near, 8);
    expect(ranked).not.toBeNull();
    const ids = ranked?.map((paper) => paper.id) ?? [];
    expect(ids[0]).toBe("itest-near");
    expect(ids).toContain("itest-far");
    expect(ids).not.toContain("itest-short");
    expect(ids).not.toContain("itest-hidden");
    expect(ranked?.[0]?.score).toBeGreaterThan(0.99);

    // The vector is stored once, in embedding_vec, and is still readable for "similar papers".
    const stored = await getPool().query<{ json_null: boolean; has_vec: boolean }>(
      `select embedding is null as json_null, embedding_vec is not null as has_vec from papers where id = 'itest-near'`
    );
    expect(stored.rows[0]).toEqual({ json_null: true, has_vec: true });
    expect((await getPaperEmbedding("itest-near"))?.length).toBe(EMBEDDING_DIMENSIONS);

    const index = await getPool().query(
      `select 1 from pg_indexes where tablename = 'papers' and indexname = 'papers_embedding_halfvec_hnsw_idx'`
    );
    expect(index.rowCount).toBe(1);
  });

  it("claims a queued job once and reuses the reservation for that paper", async () => {
    const session = await createAnonymousSession();
    if (!session) throw new Error("Session was not created.");
    sessionIds.push(session.id);
    await upsertPaper(
      {
        id: "itest-job",
        title: "Job paper",
        authors: ["Ada"],
        abstract: "Queued so a restart can claim it.",
        venue: "User provided",
      },
      { visibility: "private", ownerSessionId: session.id }
    );
    const inserted = await getPool().query<{ id: string; created_at: Date }>(
      `insert into analysis_jobs (paper_id, status, owner_session_id)
       values ('itest-job', 'queued', $1)
       returning id, created_at`,
      [session.id]
    );
    const jobId = inserted.rows[0]?.id;
    if (!jobId) throw new Error("Job was not created.");
    const first = await claimJobForResume(jobId);
    expect(first?.paperId).toBe("itest-job");
    expect(await claimJobForResume(jobId)).toBeNull();

    const reserved = await reserveAnalysisUsage({
      sessionId: session.id,
      paperId: "itest-job",
      limit: 3,
    });
    expect(reserved.ok).toBe(true);
    if (!reserved.ok || !first) return;
    const reused = await findReusableReservation({
      paperId: "itest-job",
      sessionId: session.id,
      since: first.createdAt,
    });
    expect(reused).toBe(reserved.id);
  });
});
