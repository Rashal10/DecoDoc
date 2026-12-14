import { nanoid } from "nanoid";
import type { Analysis, AnalysisStage, Paper, PaperSource } from "@decodoc/shared";
import { analyzePaper as generatePaperAnalysis, embedText, extractMetadataFromText } from "./ai";
import { resolveCitationNetwork } from "./citations";
import { citationsAreFresh } from "./citationFreshness";
import {
  claimAnalysisJob,
  claimJobForResume,
  failStaleAnalysisJobs,
  findReusableReservation,
  getAnalysis,
  getAnalysisJob,
  getAnalysisRecord,
  getPaper,
  getPaperEmbedding,
  listResumableJobIds,
  markAnalysisJob,
  releaseAnalysisUsage,
  reserveAnalysisUsage,
  saveAnalysis,
  savePaperSource,
  setAnalysisJobStage,
  toPublicPaper,
  touchAnalysisJob,
  upsertPaper,
  type StoredPaper,
} from "./db";
import { config } from "./config";
import { cleanSourceText, groundEvidence, splitPages } from "./evidence";
import { HttpError } from "./httpError";
import { errorFields, logEvent, withLogContext } from "./logger";
import { isDatabaseReady } from "./init-db";
import { inputTypeForStoredPaper, isJobTracked, jobResultsOpen, noteJobRunning, noteJobStopped } from "./jobState";
import { canReadPaper } from "./paperAccess";
import { assertAnalyzePairing, lookupMatchesPaper, normalizeDoi, validateResolvedArxivPaper } from "./paperIdentity";
import { ANONYMOUS_LIMIT, AUTH_DAILY_LIMIT } from "./quota";
import { Semaphore } from "./semaphore";
import { detectPaperIdentifiers, enrichSemanticScholar, extractArxivId, fetchArxiv, fetchArxivPdfExcerpt, fetchDoi, paperFromText } from "./sources";

// Bounds concurrent LLM generations so bursts do not overrun provider rate limits or server memory.
const jobSlots = new Semaphore(config.maxConcurrentJobs);

export type AnalysisAuth = {
  userId?: string;
  sessionId?: string;
};

export type AnalysisOutcome =
  | { status: "ready"; paper: Paper; analysis: Analysis }
  | { status: "pending"; jobId: string };

function ownershipFor(inputType: string, auth: AnalysisAuth) {
  if (inputType === "arxiv" || inputType === "doi") {
    return { visibility: "public" as const, ownerUserId: null, ownerSessionId: null };
  }
  if (!auth.userId && !auth.sessionId) {
    throw new HttpError(401, "SESSION_REQUIRED", "Session required.");
  }
  if (auth.userId) {
    return { visibility: "private" as const, ownerUserId: auth.userId, ownerSessionId: null };
  }
  return { visibility: "private" as const, ownerUserId: null, ownerSessionId: auth.sessionId ?? null };
}

function textForEmbedding(paper: Paper): string {
  const text = `${paper.title}\n${paper.abstract}`;
  return text.length > 8_000 ? text.slice(0, 8_000) : text;
}

async function resolvePaper(inputType: string, value: string, title?: string): Promise<Paper> {
  if (inputType === "arxiv") return enrichSemanticScholar(await fetchArxiv(value));
  if (inputType === "doi") return enrichSemanticScholar(await fetchDoi(value));
  if (inputType === "pdf") {
    return {
      id: `local:${nanoid(10)}`,
      title: title || "Uploaded PDF",
      authors: ["Unknown"],
      abstract: value,
      venue: "Uploaded PDF",
    };
  }
  return paperFromText(value, title);
}

/**
 * The paper as the model sees it, plus the same text page by page (kept so the analysis can link
 * its claims to the passage they came from).
 */
async function paperForModel(paper: Paper, inputType: string): Promise<{ paper: Paper; source: PaperSource }> {
  const abstractOnly: PaperSource = { kind: "abstract", pages: [cleanSourceText(paper.abstract)] };
  if (inputType === "pdf") {
    const pages = splitPages(paper.abstract);
    return { paper, source: pages.length ? { kind: "pdf", pages } : abstractOnly };
  }
  if (inputType !== "arxiv" || !paper.arxivId) return { paper, source: abstractOnly };
  try {
    const excerpt = await fetchArxivPdfExcerpt(paper.arxivId);
    if (!excerpt) return { paper, source: abstractOnly };
    return {
      paper: {
        ...paper,
        abstract: `${paper.abstract}\n\nPaper text excerpt:\n${excerpt}`.slice(0, 28_000),
      },
      source: {
        kind: "pdf",
        pages: splitPages(excerpt),
        pdfUrl: `https://arxiv.org/pdf/${encodeURIComponent(paper.arxivId)}`,
      },
    };
  } catch (error) {
    console.warn("arXiv PDF excerpt skipped:", error);
    return { paper, source: abstractOnly };
  }
}

type StageReporter = (stage: AnalysisStage) => Promise<void>;

/**
 * The paper as sent to the citation services. Uploaded PDFs have no stored arXiv ID or DOI (those
 * columns are unique and identify the public copy), so they are read from the PDF's first page here.
 */
export function citationLookupPaper(paper: StoredPaper): Paper {
  const base = toPublicPaper(paper);
  if (paper.visibility !== "private" || base.arxivId || base.doi) return base;
  return { ...base, ...detectPaperIdentifiers(paper.abstract) };
}

async function withCitations(paper: StoredPaper, analysis: Analysis): Promise<Analysis> {
  return { ...analysis, citations: await resolveCitationNetwork(citationLookupPaper(paper)) };
}

function quotaError(auth: AnalysisAuth, used: number): HttpError {
  if (auth.userId) {
    return new HttpError(
      429,
      "DAILY_LIMIT",
      `You have reached your daily limit of ${AUTH_DAILY_LIMIT} analyses. Try again tomorrow.`,
      { used, limit: AUTH_DAILY_LIMIT, remaining: 0 }
    );
  }
  return new HttpError(401, "LOGIN_REQUIRED", "You have used your 3 free analyses. Sign in to continue.", {
    used,
    limit: ANONYMOUS_LIMIT,
    remaining: 0,
  });
}

async function enrichPdf(paper: StoredPaper): Promise<StoredPaper> {
  const meta = await extractMetadataFromText(paper.abstract, paper.title);
  return upsertPaper(
    {
      ...toPublicPaper(paper),
      title: meta.title || paper.title,
      authors: meta.authors?.length ? meta.authors : paper.authors,
      year: meta.year ?? paper.year,
      venue: meta.venue || paper.venue,
    },
    {
      visibility: paper.visibility,
      ownerUserId: paper.ownerUserId,
      ownerSessionId: paper.ownerSessionId,
    }
  );
}

async function generateReserved(
  paper: StoredPaper,
  inputType: string,
  modelName: string | undefined,
  auth: AnalysisAuth,
  options?: { resume?: boolean; reservedSince?: Date; onStage?: StageReporter }
): Promise<Analysis> {
  const stage = options?.onStage ?? (async () => undefined);
  let usageId: string | null = null;
  try {
    if (options?.resume && options.reservedSince) {
      usageId = await findReusableReservation({
        paperId: paper.id,
        userId: auth.userId ?? null,
        sessionId: auth.sessionId ?? null,
        since: options.reservedSince,
      });
    }
    if (!usageId) {
      const reservation = await reserveAnalysisUsage({
        userId: auth.userId ?? null,
        sessionId: auth.sessionId ?? null,
        paperId: paper.id,
        limit: auth.userId ? AUTH_DAILY_LIMIT : ANONYMOUS_LIMIT,
      });
      if (!reservation.ok) throw quotaError(auth, reservation.used);
      usageId = reservation.id;
    }

    await stage("reading");
    const source = inputType === "pdf" ? await enrichPdf(paper) : paper;
    const { paper: modelPaper, source: paperText } = await paperForModel(toPublicPaper(source), inputType);
    await stage("analyzing");
    let analysis = await generatePaperAnalysis(modelPaper, modelName);
    analysis = { ...analysis, paperId: source.id };
    // Quotes the model cites are kept only if they really are in the paper.
    await stage("grounding");
    analysis = groundEvidence(analysis, paperText);
    await stage("citations");
    analysis = await withCitations(source, analysis);
    assertAnalyzePairing(source, analysis);
    await stage("saving");
    // The source text only powers "show in context"; failing to keep it must not lose the analysis.
    await savePaperSource(source.id, paperText).catch((error) => {
      logEvent("paper_source_not_saved", errorFields(error), "warn");
    });
    await saveAnalysis(analysis, { citationsFetchedAt: new Date() });
    return analysis;
  } catch (error) {
    if (usageId && jobResultsOpen()) await releaseAnalysisUsage(usageId);
    throw error;
  }
}

function runGeneration(
  jobId: string,
  paper: StoredPaper,
  inputType: string,
  modelName: string | undefined,
  auth: AnalysisAuth,
  resume = false
): Promise<Analysis> {
  return withLogContext({ jobId }, () => generateInJob(jobId, paper, inputType, modelName, auth, resume));
}

async function generateInJob(
  jobId: string,
  paper: StoredPaper,
  inputType: string,
  modelName: string | undefined,
  auth: AnalysisAuth,
  resume: boolean
): Promise<Analysis> {
  noteJobRunning(jobId);
  const queuedAt = performance.now();
  // Started before waiting for a slot so a queued job is not mistaken for an abandoned one.
  const heartbeat = setInterval(() => {
    void touchAnalysisJob(jobId).catch((error) => {
      console.warn("Could not refresh analysis job heartbeat:", error);
    });
  }, 20_000);
  heartbeat.unref();
  let release: (() => void) | undefined;
  try {
    if (jobSlots.available === 0) {
      await markAnalysisJob(jobId, "queued");
      logEvent("job_queued", { inputType, waiting: jobSlots.pending + 1, resume });
    }
    release = await jobSlots.acquire();
    const started = performance.now();
    logEvent("job_started", { inputType, resume, waitMs: Math.round(started - queuedAt) });
    if (!jobResultsOpen()) {
      throw new HttpError(503, "SHUTTING_DOWN", "The server is restarting. The analysis will continue shortly.");
    }
    await markAnalysisJob(jobId, "running");
    const job = await getAnalysisJob(jobId);
    const analysis = await generateReserved(paper, inputType, modelName, auth, {
      resume,
      reservedSince: job?.createdAt,
      onStage: (stage) =>
        setAnalysisJobStage(jobId, stage).catch((error) => {
          console.warn("Could not record analysis stage:", error);
        }),
    });
    if (!jobResultsOpen()) {
      throw new HttpError(503, "SHUTTING_DOWN", "The server is restarting. The analysis will continue shortly.");
    }
    await markAnalysisJob(jobId, "done");
    logEvent("job_done", { inputType, ms: Math.round(performance.now() - queuedAt) });
    return analysis;
  } catch (error) {
    // Error messages can quote paper titles, so only the code and type are logged.
    logEvent("job_failed", { inputType, ms: Math.round(performance.now() - queuedAt), ...errorFields(error) }, "error");
    if (jobResultsOpen()) {
      const message = error instanceof Error ? error.message : "Analysis failed.";
      await markAnalysisJob(jobId, "failed", message);
    }
    throw error;
  } finally {
    release?.();
    clearInterval(heartbeat);
    noteJobStopped(jobId);
  }
}

/**
 * Claims a queued or abandoned job and starts it in the background.
 * Returns true when generation was dispatched (it then occupies a job slot).
 */
async function resumeClaimedJob(jobId: string): Promise<boolean> {
  if (isJobTracked(jobId) || !jobResultsOpen()) return false;
  const claimed = await claimJobForResume(jobId);
  if (!claimed || !jobResultsOpen()) return false;
  const paper = await getPaper(claimed.paperId);
  if (!paper) {
    await markAnalysisJob(jobId, "failed", "The paper for this analysis is missing.");
    return false;
  }
  const existing = await getAnalysis(paper.id);
  if (existing) {
    await markAnalysisJob(jobId, "done");
    return false;
  }
  if (!claimed.ownerUserId && !claimed.ownerSessionId) {
    await markAnalysisJob(jobId, "failed", "This analysis could not be resumed.");
    return false;
  }
  void runGeneration(
    jobId,
    paper,
    inputTypeForStoredPaper(paper),
    undefined,
    { userId: claimed.ownerUserId ?? undefined, sessionId: claimed.ownerSessionId ?? undefined },
    true
  ).catch((error) => {
    console.error("Resumed analysis job failed:", error);
  });
  return true;
}

let resumeInFlight = false;
let resumeTimer: NodeJS.Timeout | undefined;

export async function resumeInterruptedJobs(): Promise<void> {
  if (!jobResultsOpen() || resumeInFlight || !isDatabaseReady()) return;
  resumeInFlight = true;
  try {
    await failStaleAnalysisJobs();
    // Only claim as many jobs as there are free slots; the rest stay queued for the next tick
    // (or for another instance) instead of sitting claimed behind one slow job.
    let slots = jobSlots.available;
    if (slots === 0) return;
    const ids = await listResumableJobIds();
    for (const id of ids) {
      if (slots === 0 || !jobResultsOpen()) return;
      try {
        if (await resumeClaimedJob(id)) slots -= 1;
      } catch (error) {
        console.error("Could not resume analysis job:", error);
      }
    }
  } finally {
    resumeInFlight = false;
  }
}

export function startJobResumeLoop(): void {
  if (resumeTimer) return;
  void resumeInterruptedJobs().catch((error) => {
    console.error("Could not resume analysis jobs:", error);
  });
  resumeTimer = setInterval(() => {
    void resumeInterruptedJobs().catch((error) => {
      console.error("Could not resume analysis jobs:", error);
    });
  }, 60_000);
  resumeTimer.unref();
}

export function stopJobResumeLoop(): void {
  if (!resumeTimer) return;
  clearInterval(resumeTimer);
  resumeTimer = undefined;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForJob(jobId: string, paperId: string): Promise<Analysis> {
  const started = Date.now();
  while (Date.now() - started < 170_000) {
    const job = await getAnalysisJob(jobId);
    if (!job) throw new HttpError(404, "JOB_NOT_FOUND", "Analysis job not found.");
    if (job.status === "done") {
      const analysis = await getAnalysis(paperId);
      if (!analysis) throw new HttpError(500, "ANALYSIS_MISSING", "The analysis finished without a saved result.");
      return analysis;
    }
    if (job.status === "failed") {
      throw new HttpError(500, "ANALYSIS_FAILED", job.error || "Analysis failed.");
    }
    await sleep(1500);
  }
  throw new HttpError(504, "ANALYSIS_TIMEOUT", "Analysis is still running. Open the paper again in a minute.");
}

export async function loadPaperForReader(paper: StoredPaper): Promise<{ paper: Paper; analysis: Analysis | null }> {
  const record = await getAnalysisRecord(paper.id);
  if (!record) return { paper: toPublicPaper(paper), analysis: null };

  try {
    assertAnalyzePairing(paper, record.analysis);
  } catch {
    return { paper: toPublicPaper(paper), analysis: null };
  }

  if (citationsAreFresh(record.citationsFetchedAt)) {
    return { paper: toPublicPaper(paper), analysis: record.analysis };
  }

  try {
    const analysis = await withCitations(paper, record.analysis);
    await saveAnalysis(analysis, { citationsFetchedAt: new Date() });
    return { paper: toPublicPaper(paper), analysis };
  } catch (error) {
    console.warn("Citation refresh skipped:", error);
    return { paper: toPublicPaper(paper), analysis: record.analysis };
  }
}

/** The stored-paper lookup key for an arXiv or DOI input, without any network call. */
export function storedLookupKey(inputType: string, value: string): string | null {
  if (inputType === "arxiv") return extractArxivId(value);
  if (inputType === "doi") return normalizeDoi(value);
  return null;
}

async function findStoredPaper(inputType: string, value: string, auth: AnalysisAuth): Promise<StoredPaper | null> {
  const lookup = storedLookupKey(inputType, value);
  if (!lookup) return null;
  const existing = await getPaper(lookup);
  if (!existing || !lookupMatchesPaper(lookup, existing) || !canReadPaper(existing, auth)) return null;
  return existing;
}

async function readyFromCache(paper: StoredPaper): Promise<AnalysisOutcome | null> {
  const cached = await getAnalysis(paper.id);
  if (!cached) return null;
  try {
    assertAnalyzePairing(paper, cached);
    const loaded = await loadPaperForReader(paper);
    if (loaded.analysis) return { status: "ready", paper: loaded.paper, analysis: loaded.analysis };
  } catch (error) {
    console.warn("Discarding mismatched cached analysis:", error);
  }
  return null;
}

/** Reuses a stored public paper, embedding it only if no embedding was saved yet. */
async function ensureEmbedded(paper: StoredPaper): Promise<StoredPaper> {
  if (paper.visibility !== "public" || (await getPaperEmbedding(paper.id))) return paper;
  const embedding = await embedText(textForEmbedding(paper));
  return upsertPaper(toPublicPaper(paper), { visibility: "public", embedding });
}

export async function executeAnalysis(params: {
  inputType: string;
  value: string;
  title?: string;
  modelName?: string;
  asyncMode: boolean;
  auth: AnalysisAuth;
}): Promise<AnalysisOutcome> {
  const ownership = ownershipFor(params.inputType, params.auth);

  // Known arXiv/DOI papers are answered from Postgres before any arXiv, Crossref,
  // Semantic Scholar or Gemini call is made.
  const stored = await findStoredPaper(params.inputType, params.value, params.auth);
  if (stored) {
    const ready = await readyFromCache(stored);
    if (ready) {
      logEvent("analysis_cache", { inputType: params.inputType, result: "hit", stage: "before_fetch" });
      return ready;
    }
  }

  let paper: StoredPaper;
  if (stored) {
    paper = await ensureEmbedded(stored);
  } else {
    const resolved = await resolvePaper(params.inputType, params.value, params.title);
    if (params.inputType === "arxiv") validateResolvedArxivPaper(resolved);

    const embedding = ownership.visibility === "public" ? await embedText(textForEmbedding(resolved)) : undefined;
    paper = await upsertPaper(resolved, { ...ownership, embedding });

    const ready = await readyFromCache(paper);
    if (ready) {
      logEvent("analysis_cache", { inputType: params.inputType, result: "hit", stage: "after_fetch" });
      return ready;
    }
  }
  logEvent("analysis_cache", { inputType: params.inputType, result: "miss", storedPaper: Boolean(stored) });

  const job = await claimAnalysisJob(paper.id, {
    userId: params.auth.userId ?? null,
    sessionId: params.auth.userId ? null : params.auth.sessionId ?? null,
  });

  if (!job.shouldRun) {
    logEvent("job_joined", { jobId: job.id, inputType: params.inputType });
    if (params.asyncMode) return { status: "pending", jobId: job.id };
    const analysis = await waitForJob(job.id, paper.id);
    return { status: "ready", paper: toPublicPaper(paper), analysis };
  }

  noteJobRunning(job.id);
  if (params.asyncMode) {
    void runGeneration(job.id, paper, params.inputType, params.modelName, params.auth).catch((error) => {
      console.error("Analysis job failed:", error);
    });
    return { status: "pending", jobId: job.id };
  }

  const analysis = await runGeneration(job.id, paper, params.inputType, params.modelName, params.auth);
  return { status: "ready", paper: toPublicPaper(paper), analysis };
}
