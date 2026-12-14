import type { Server } from "node:http";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { StoredPaper } from "./db";
import { setLogSink } from "./logger";

// Route-level tests: real Express app and middleware, with the database, AI and network mocked.

const SESSION = "11111111-1111-4111-8111-111111111111";
const OTHER_SESSION = "22222222-2222-4222-8222-222222222222";

const publicPaper: StoredPaper = {
  id: "arxiv:1706.03762",
  title: "Attention Is All You Need",
  authors: ["Ashish Vaswani"],
  abstract: "The dominant sequence transduction models...",
  arxivId: "1706.03762",
  visibility: "public",
  ownerUserId: null,
  ownerSessionId: null,
};
const privatePaper: StoredPaper = {
  id: "local:abc123",
  title: "My upload",
  authors: ["Unknown"],
  abstract: "Private text.",
  venue: "Uploaded PDF",
  visibility: "private",
  ownerUserId: null,
  ownerSessionId: SESSION,
};
const analysisFor = (paperId: string) => ({ paperId, schemaVersion: 5, tldr: "tl;dr" });

const db = vi.hoisted(() => ({
  createAnonymousSession: vi.fn(),
  getAnonymousSession: vi.fn(),
  getUserById: vi.fn(),
  getPaper: vi.fn(),
  getAnalysis: vi.fn(),
  getAnalysisRecord: vi.fn(),
  getAnalysisJob: vi.fn(),
  getPaperEmbedding: vi.fn(),
  upsertPaper: vi.fn(),
  saveAnalysis: vi.fn(),
  claimAnalysisJob: vi.fn(),
  markAnalysisJob: vi.fn(),
  touchAnalysisJob: vi.fn(),
  reserveAnalysisUsage: vi.fn(),
  releaseAnalysisUsage: vi.fn(),
  findReusableReservation: vi.fn(),
  countAnonymousUsage: vi.fn(),
  countDailyUserUsage: vi.fn(),
  getUserByEmail: vi.fn(),
  createPasswordResetToken: vi.fn(),
  findPasswordResetToken: vi.fn(),
  consumePasswordResetToken: vi.fn(),
  claimAnonymousOwnership: vi.fn(),
  getUserReviewCards: vi.fn(),
  getPaperSource: vi.fn(),
  getUserTags: vi.fn(),
  saveUserTags: vi.fn(),
  isUniqueViolation: () => false,
  toPublicPaper: (paper: StoredPaper) => {
    const { visibility: _v, ownerUserId: _u, ownerSessionId: _s, ...rest } = paper;
    return rest;
  },
}));
const ai = vi.hoisted(() => ({
  embedText: vi.fn(),
  analyzePaper: vi.fn(),
  extractMetadataFromText: vi.fn(),
  answerPaperQuestion: vi.fn(),
  comparePapers: vi.fn(),
  MAX_QUESTION_CHARS: 500,
}));
const mailer = vi.hoisted(() => ({
  sendEmail: vi.fn(async () => undefined),
  passwordResetEmail: vi.fn(() => ({ to: "x", subject: "s", text: "t", html: "h" })),
}));

vi.mock("./db", () => db);
vi.mock("./ai", () => ai);
vi.mock("./mailer", () => mailer);
vi.mock("./citations", () => ({ resolveCitationNetwork: vi.fn(async () => ({ nodes: [], edges: [] })) }));
const dbState = vi.hoisted(() => ({ ready: true }));
vi.mock("./init-db", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./init-db")>();
  return {
    isDatabaseReady: () => dbState.ready,
    isDatabaseConnectionError: actual.isDatabaseConnectionError,
    getPool: () => ({ query: async () => ({ rows: [{ ok: 1 }] }) }),
    getDb: vi.fn(),
  };
});

const { createApp } = await import("./app");

let server: Server;
let base = "";
const origin = "http://localhost:5173";

beforeAll(async () => {
  setLogSink(() => undefined);
  server = await new Promise<Server>((resolve) => {
    const instance = createApp().listen(0, "127.0.0.1", () => resolve(instance));
  });
  const address = server.address();
  base = `http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

beforeEach(() => {
  vi.clearAllMocks();
  dbState.ready = true;
  db.createAnonymousSession.mockResolvedValue({ id: SESSION });
  db.getAnonymousSession.mockImplementation(async (id: string) => (id === SESSION || id === OTHER_SESSION ? { id } : null));
  db.getUserById.mockResolvedValue(null);
  db.countAnonymousUsage.mockResolvedValue(0);
  db.getPaper.mockImplementation(async (id: string) =>
    id === publicPaper.id || id === "1706.03762" ? publicPaper : id === privatePaper.id ? privatePaper : null
  );
  db.getAnalysisRecord.mockImplementation(async (id: string) => ({ analysis: analysisFor(id), citationsFetchedAt: new Date() }));
  db.getAnalysis.mockImplementation(async (id: string) => analysisFor(id));
  db.markAnalysisJob.mockResolvedValue(undefined);
  db.touchAnalysisJob.mockResolvedValue(undefined);
  db.reserveAnalysisUsage.mockResolvedValue({ ok: true, id: "usage-1" });
  db.saveAnalysis.mockResolvedValue(undefined);
  ai.analyzePaper.mockImplementation(async (paper: { id: string }) => analysisFor(paper.id));
});

const json = (body: unknown, cookie?: string) => ({
  method: "POST",
  headers: { "content-type": "application/json", origin, ...(cookie ? { cookie } : {}) },
  body: JSON.stringify(body),
});

describe("database outages", () => {
  it("answers 503 DATABASE_UNAVAILABLE while the database is not connected, and keeps health up", async () => {
    dbState.ready = false;
    const res = await fetch(`${base}/api/paper/${encodeURIComponent(publicPaper.id)}`);
    expect(res.status).toBe(503);
    expect(res.headers.get("retry-after")).toBe("10");
    expect((await res.json()).error).toBe("DATABASE_UNAVAILABLE");
    expect(db.getPaper).not.toHaveBeenCalled();
    expect(db.createAnonymousSession).not.toHaveBeenCalled();

    const health = await fetch(`${base}/api/health`);
    expect(health.status).toBe(200);
    expect(await health.json()).toMatchObject({ ok: true, database: false });
  });

  it("maps a lost connection during a request to 503 instead of 500", async () => {
    db.getPaper.mockRejectedValueOnce(Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:5432"), { code: "ECONNREFUSED" }));
    const res = await fetch(`${base}/api/paper/${encodeURIComponent(publicPaper.id)}`);
    expect(res.status).toBe(503);
    expect((await res.json()).error).toBe("DATABASE_UNAVAILABLE");
  });
});

describe("session lifecycle over HTTP", () => {
  it("never creates a session for health checks", async () => {
    const res = await fetch(`${base}/api/health`);
    expect(res.status).toBe(200);
    expect(res.headers.get("set-cookie")).toBeNull();
    expect(res.headers.get("x-request-id")).toMatch(/^[0-9a-f-]{36}$/);
    expect(db.createAnonymousSession).not.toHaveBeenCalled();
  });

  it("does not create a session just to read a public paper", async () => {
    const res = await fetch(`${base}/api/paper/${encodeURIComponent(publicPaper.id)}`);
    expect(res.status).toBe(200);
    expect(res.headers.get("set-cookie")).toBeNull();
  });
});

describe("POST /api/analyze", () => {
  it("answers a cached arXiv paper and gives an anonymous visitor a persistent session", async () => {
    const res = await fetch(`${base}/api/analyze`, json({ inputType: "arxiv", value: "1706.03762", async: true }));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { paper: { id: string } };
    expect(body.paper.id).toBe(publicPaper.id);
    const cookie = res.headers.get("set-cookie") ?? "";
    expect(cookie).toContain(`decodoc_sid=${SESSION}`);
    expect(cookie).toMatch(/Max-Age=604800/);
    expect(cookie).toMatch(/Path=\//);
    expect(ai.embedText).not.toHaveBeenCalled();
  });

  it("queues a new abstract analysis as a job", async () => {
    db.getAnalysis.mockResolvedValue(null);
    db.upsertPaper.mockResolvedValue(privatePaper);
    db.claimAnalysisJob.mockResolvedValue({ id: "job-1", shouldRun: true });
    db.getAnalysisJob.mockResolvedValue({ id: "job-1", createdAt: new Date() });
    const res = await fetch(
      `${base}/api/analyze`,
      json({ inputType: "abstract", value: "A long enough abstract about transformers.", async: true }, `decodoc_sid=${SESSION}`)
    );
    expect(res.status).toBe(202);
    await expect(res.json()).resolves.toEqual({ jobId: "job-1", status: "queued" });
  });

  it("rejects invalid input", async () => {
    const res = await fetch(`${base}/api/analyze`, json({ inputType: "arxiv", value: "x" }));
    expect(res.status).toBe(400);
  });

  it("asks anonymous visitors to sign in after the free analyses", async () => {
    db.countAnonymousUsage.mockResolvedValue(3);
    const res = await fetch(`${base}/api/analyze`, json({ inputType: "arxiv", value: "1706.03762" }, `decodoc_sid=${SESSION}`));
    expect(res.status).toBe(401);
    await expect(res.json()).resolves.toMatchObject({ error: "LOGIN_REQUIRED" });
  });
});

describe("POST /api/upload-pdf", () => {
  const pdfBytes = new TextEncoder().encode("%PDF-1.4 fake");

  function form(text: string, bytes: Uint8Array = pdfBytes) {
    const body = new FormData();
    body.append("pdf", new Blob([bytes], { type: "application/pdf" }), "paper.pdf");
    body.append("text", text);
    body.append("async", "true");
    return body;
  }

  it("uses the browser text and queues the analysis", async () => {
    db.upsertPaper.mockResolvedValue(privatePaper);
    db.getAnalysis.mockResolvedValue(null);
    db.claimAnalysisJob.mockResolvedValue({ id: "job-pdf", shouldRun: false });
    const res = await fetch(`${base}/api/upload-pdf`, {
      method: "POST",
      headers: { origin, cookie: `decodoc_sid=${SESSION}` },
      body: form("Extracted paper text. ".repeat(10)),
    });
    expect(res.status).toBe(202);
    await expect(res.json()).resolves.toEqual({ jobId: "job-pdf", status: "queued" });
    expect(db.upsertPaper.mock.calls[0]?.[1]).toMatchObject({ visibility: "private", ownerSessionId: SESSION });
  });

  it("rejects files that are not PDFs", async () => {
    const res = await fetch(`${base}/api/upload-pdf`, {
      method: "POST",
      headers: { origin, cookie: `decodoc_sid=${SESSION}` },
      body: form("text", new TextEncoder().encode("hello")),
    });
    expect(res.status).toBe(400);
  });
});

describe("private paper isolation", () => {
  it("serves a private paper only to its owner", async () => {
    const path = `${base}/api/paper/${encodeURIComponent(privatePaper.id)}`;
    expect((await fetch(path)).status).toBe(404);
    expect((await fetch(path, { headers: { cookie: `decodoc_sid=${OTHER_SESSION}` } })).status).toBe(404);
    const owner = await fetch(path, { headers: { cookie: `decodoc_sid=${SESSION}` } });
    expect(owner.status).toBe(200);
  });

  it("hides another visitor's job", async () => {
    db.getAnalysisJob.mockResolvedValue({ id: "job-2", paperId: privatePaper.id, status: "done" });
    expect((await fetch(`${base}/api/jobs/job-2`, { headers: { cookie: `decodoc_sid=${OTHER_SESSION}` } })).status).toBe(404);
    const owner = await fetch(`${base}/api/jobs/job-2`, { headers: { cookie: `decodoc_sid=${SESSION}` } });
    await expect(owner.json()).resolves.toMatchObject({ status: "done", paper: { id: privatePaper.id } });
  });

  it("reports a failed job's message", async () => {
    db.getAnalysisJob.mockResolvedValue({ id: "job-3", paperId: publicPaper.id, status: "failed", error: "LLM down" });
    await expect((await fetch(`${base}/api/jobs/job-3`)).json()).resolves.toEqual({
      jobId: "job-3",
      status: "failed",
      message: "LLM down",
    });
  });
});

describe("password reset", () => {
  it("answers the same way whether or not the account exists", async () => {
    db.getUserByEmail.mockResolvedValueOnce(null);
    const unknown = await fetch(`${base}/api/auth/forgot-password`, json({ email: "nobody@example.com" }));
    expect(unknown.status).toBe(200);
    await expect(unknown.json()).resolves.toEqual({ ok: true });
    expect(db.createPasswordResetToken).not.toHaveBeenCalled();

    db.getUserByEmail.mockResolvedValueOnce({ id: "user-1", email: "ada@example.com" });
    const known = await fetch(`${base}/api/auth/forgot-password`, json({ email: "ada@example.com" }));
    expect(known.status).toBe(200);
    await expect(known.json()).resolves.toEqual({ ok: true });
    expect(db.createPasswordResetToken).toHaveBeenCalledTimes(1);
    expect(mailer.sendEmail).toHaveBeenCalledTimes(1);
  });

  it("rejects malformed and unknown tokens", async () => {
    const malformed = await fetch(`${base}/api/auth/reset-password`, json({ token: "short", password: "new-password-1" }));
    expect(malformed.status).toBe(400);
    db.findPasswordResetToken.mockResolvedValue(null);
    const unknown = await fetch(
      `${base}/api/auth/reset-password`,
      json({ token: "a".repeat(43), password: "new-password-1" })
    );
    await expect(unknown.json()).resolves.toMatchObject({ error: "RESET_TOKEN_INVALID" });
  });

  it("signs the user in and claims their anonymous papers", async () => {
    db.findPasswordResetToken.mockResolvedValue({
      id: "tok-1",
      userId: "user-1",
      expiresAt: new Date(Date.now() + 60_000),
      usedAt: null,
    });
    db.consumePasswordResetToken.mockResolvedValue({ id: "user-1", email: "ada@example.com", displayName: null });
    const res = await fetch(
      `${base}/api/auth/reset-password`,
      json({ token: "b".repeat(43), password: "new-password-1" }, `decodoc_sid=${SESSION}`)
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("set-cookie")).toContain("decodoc_auth=");
    expect(db.claimAnonymousOwnership).toHaveBeenCalledWith(SESSION, "user-1");
  });
});

describe("paper tools", () => {
  it("answers questions about a readable paper", async () => {
    ai.answerPaperQuestion.mockResolvedValue("  Because attention.  ");
    const res = await fetch(
      `${base}/api/paper/${encodeURIComponent(publicPaper.id)}/ask`,
      json({ question: "Why attention?" })
    );
    await expect(res.json()).resolves.toEqual({ answer: "Because attention." });
  });

  it("refuses questions about a paper the reader cannot open", async () => {
    const res = await fetch(`${base}/api/paper/${encodeURIComponent(privatePaper.id)}/ask`, json({ question: "Why?" }));
    expect(res.status).toBe(404);
    expect(ai.answerPaperQuestion).not.toHaveBeenCalled();
  });

  it("compares two to four papers in the requested order", async () => {
    expect((await fetch(`${base}/api/papers/compare`, json({ paperIds: [publicPaper.id] }))).status).toBe(400);
    ai.comparePapers.mockResolvedValue([
      { paperId: privatePaper.id, title: "x", novelty: 1, performance: 1, efficiency: 1, difficulty: 1, impact: 1, citationPotential: 1, summary: "b" },
      { paperId: publicPaper.id, title: "y", novelty: 2, performance: 2, efficiency: 2, difficulty: 2, impact: 2, citationPotential: 2, summary: "a" },
    ]);
    const res = await fetch(
      `${base}/api/papers/compare`,
      json({ paperIds: [publicPaper.id, privatePaper.id] }, `decodoc_sid=${SESSION}`)
    );
    const body = (await res.json()) as { rows: Array<{ paperId: string; title: string }> };
    expect(body.rows.map((row) => row.paperId)).toEqual([publicPaper.id, privatePaper.id]);
    expect(body.rows[0]?.title).toBe(publicPaper.title);
  });
});

describe("study sync auth", () => {
  it("requires an account", async () => {
    expect((await fetch(`${base}/api/review/cards`)).status).toBe(401);
    expect((await fetch(`${base}/api/library/notes`)).status).toBe(401);
    expect((await fetch(`${base}/api/library/tags`)).status).toBe(401);
  });
});

describe("paper source text", () => {
  it("serves a public paper's source pages", async () => {
    db.getPaperSource.mockResolvedValue({ kind: "pdf", pages: ["p1", "p2"], pdfUrl: "https://arxiv.org/pdf/1706.03762" });
    const res = await fetch(`${base}/api/paper/${encodeURIComponent(publicPaper.id)}/source`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ kind: "pdf", pages: ["p1", "p2"], pdfUrl: "https://arxiv.org/pdf/1706.03762" });
  });

  it("hides a private upload's text from other sessions", async () => {
    db.getPaperSource.mockResolvedValue({ kind: "pdf", pages: ["secret"] });
    const path = `${base}/api/paper/${encodeURIComponent(privatePaper.id)}/source`;
    expect((await fetch(path, { headers: { cookie: `decodoc_sid=${OTHER_SESSION}` } })).status).toBe(404);
    expect((await fetch(path, { headers: { cookie: `decodoc_sid=${SESSION}` } })).status).toBe(200);
  });

  it("answers 404 NO_SOURCE for analyses made before sources were kept", async () => {
    db.getPaperSource.mockResolvedValue(null);
    const res = await fetch(`${base}/api/paper/${encodeURIComponent(publicPaper.id)}/source`);
    expect(res.status).toBe(404);
    expect((await res.json()).error).toBe("NO_SOURCE");
  });
});

describe("job progress", () => {
  it("reports the current stage of a running job", async () => {
    db.getAnalysisJob.mockResolvedValue({ id: "job-9", paperId: publicPaper.id, status: "running", stage: "analyzing" });
    const res = await fetch(`${base}/api/jobs/job-9`);
    expect(await res.json()).toEqual({ jobId: "job-9", status: "running", stage: "analyzing" });
  });
});

describe("normalizeTags", () => {
  it("trims, collapses spaces and drops case-insensitive duplicates", async () => {
    const { normalizeTags } = await import("./routes");
    expect(normalizeTags(["  NLP ", "nlp", "Thesis  ch 2", "", "Transformers"])).toEqual(["NLP", "Thesis ch 2", "Transformers"]);
  });
});
