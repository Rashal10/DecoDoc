import type { Analysis } from "@decodoc/shared";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { StoredPaper } from "./db";

const storedPaper: StoredPaper = {
  id: "arxiv:1706.03762",
  title: "Attention Is All You Need",
  authors: ["Ashish Vaswani"],
  abstract: "The dominant sequence transduction models...",
  arxivId: "1706.03762",
  visibility: "public",
  ownerUserId: null,
  ownerSessionId: null,
};
const cachedAnalysis = { paperId: "arxiv:1706.03762", schemaVersion: 5 } as unknown as Analysis;

const db = vi.hoisted(() => ({
  getPaper: vi.fn(),
  getAnalysis: vi.fn(),
  getAnalysisRecord: vi.fn(),
  getPaperEmbedding: vi.fn(),
  upsertPaper: vi.fn(),
  saveAnalysis: vi.fn(),
  claimAnalysisJob: vi.fn(),
  toPublicPaper: (paper: StoredPaper) => {
    const { visibility: _v, ownerUserId: _u, ownerSessionId: _s, ...rest } = paper;
    return rest;
  },
}));
const ai = vi.hoisted(() => ({ embedText: vi.fn(), analyzePaper: vi.fn(), extractMetadataFromText: vi.fn() }));
const sources = vi.hoisted(() => ({
  fetchArxiv: vi.fn(),
  fetchDoi: vi.fn(),
  enrichSemanticScholar: vi.fn(),
  fetchArxivPdfExcerpt: vi.fn(),
}));
const citations = vi.hoisted(() => ({ resolveCitationNetwork: vi.fn() }));

vi.mock("./db", () => db);
vi.mock("./ai", () => ai);
vi.mock("./citations", () => citations);
vi.mock("./sources", async (importOriginal) => ({ ...(await importOriginal<typeof import("./sources")>()), ...sources }));

const { executeAnalysis, storedLookupKey } = await import("./runAnalysis");

const auth = { sessionId: "session-1" };

describe("analysis cache short-circuit", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    db.getPaper.mockResolvedValue(storedPaper);
    db.getAnalysis.mockResolvedValue(cachedAnalysis);
    db.getAnalysisRecord.mockResolvedValue({ analysis: cachedAnalysis, citationsFetchedAt: new Date() });
  });

  it("builds lookup keys without network calls", () => {
    expect(storedLookupKey("arxiv", "https://arxiv.org/abs/1706.03762v5")).toBe("1706.03762");
    expect(storedLookupKey("doi", "doi:10.1000/XYZ")).toBe("10.1000/xyz");
    expect(storedLookupKey("abstract", "some text")).toBeNull();
  });

  it("answers a cached arXiv paper with zero external calls", async () => {
    const outcome = await executeAnalysis({
      inputType: "arxiv",
      value: "arXiv:1706.03762v7",
      asyncMode: false,
      auth,
    });
    expect(outcome).toMatchObject({ status: "ready", analysis: cachedAnalysis, paper: { id: "arxiv:1706.03762" } });
    expect(sources.fetchArxiv).not.toHaveBeenCalled();
    expect(sources.enrichSemanticScholar).not.toHaveBeenCalled();
    expect(ai.embedText).not.toHaveBeenCalled();
    expect(citations.resolveCitationNetwork).not.toHaveBeenCalled();
    expect(db.claimAnalysisJob).not.toHaveBeenCalled();
  });

  it("reuses a stored paper's embedding when only the analysis is missing", async () => {
    db.getAnalysis.mockResolvedValue(null);
    db.getPaperEmbedding.mockResolvedValue([0.1, 0.2]);
    db.claimAnalysisJob.mockResolvedValue({ id: "job-1", shouldRun: false });
    const outcome = await executeAnalysis({ inputType: "arxiv", value: "1706.03762", asyncMode: true, auth });
    expect(outcome).toEqual({ status: "pending", jobId: "job-1" });
    expect(sources.fetchArxiv).not.toHaveBeenCalled();
    expect(ai.embedText).not.toHaveBeenCalled();
  });

  it("embeds a stored paper only when it has no embedding yet", async () => {
    db.getAnalysis.mockResolvedValue(null);
    db.getPaperEmbedding.mockResolvedValue(null);
    ai.embedText.mockResolvedValue([0.3]);
    db.upsertPaper.mockResolvedValue(storedPaper);
    db.claimAnalysisJob.mockResolvedValue({ id: "job-2", shouldRun: false });
    await executeAnalysis({ inputType: "arxiv", value: "1706.03762", asyncMode: true, auth });
    expect(ai.embedText).toHaveBeenCalledTimes(1);
    expect(sources.fetchArxiv).not.toHaveBeenCalled();
  });

  it("falls through to resolving when the paper is not stored", async () => {
    db.getPaper.mockResolvedValue(null);
    sources.fetchArxiv.mockResolvedValue(storedPaper);
    sources.enrichSemanticScholar.mockImplementation(async (paper: unknown) => paper);
    ai.embedText.mockResolvedValue([0.3]);
    db.upsertPaper.mockResolvedValue(storedPaper);
    const outcome = await executeAnalysis({ inputType: "arxiv", value: "1706.03762", asyncMode: false, auth });
    expect(sources.fetchArxiv).toHaveBeenCalledTimes(1);
    expect(outcome.status).toBe("ready");
  });
});
