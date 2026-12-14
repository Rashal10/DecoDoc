import type { ComparisonRow, Paper } from "@decodoc/shared";
import express from "express";
import multer from "multer";
import { z } from "zod";
import { answerPaperQuestion, comparePapers, embedText, MAX_QUESTION_CHARS } from "./ai";
import { config } from "./config";
import { analyzeSchema, resolveRequestedModel } from "./analyzeInput";
import { ensureAnonymousSession, requireAuth } from "./auth";
import { canReadPaper } from "./paperAccess";
import {
  addBookmark,
  deleteUserReviewCardsForPaper,
  getUserNotes,
  getUserReviewCards,
  mergeUserReviewCards,
  saveUserNote,
  getAnalysis,
  getAnalysisJob,
  getPaper,
  getPaperEmbedding,
  getPaperSource,
  getUserTags,
  saveUserTags,
  getUserBookmarks,
  isBookmarked,
  listPublicEmbeddedPapers,
  removeBookmark,
  searchPublicByVector,
  syncBookmarks,
  toPublicPaper,
} from "./db";
import { getPool, isDatabaseReady } from "./init-db";
import { HttpError } from "./httpError";
import { lookupMatchesPaper } from "./paperIdentity";
import { isPdfBuffer, MIN_PDF_TEXT_CHARS, PDF_NO_TEXT_MESSAGE, uploadText } from "./pdfExtract";
import { getUsageStatus, checkAnalysisQuota } from "./quota";
import { analyzeAccountLimiter, analyzeNetworkLimiter, paperToolsLimiter, searchLimiter } from "./rateLimit";
import { executeAnalysis, loadPaperForReader, type AnalysisAuth } from "./runAnalysis";
import { rankPapers, toRelated, toSearchResults } from "./similarity";

export const router = express.Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: config.maxPdfBytes },
});

function readerFrom(req: express.Request): AnalysisAuth {
  return {
    userId: req.authUser?.id,
    sessionId: req.anonymousSession?.id,
  };
}

async function readablePaper(req: express.Request, lookup: string) {
  const paper = await getPaper(lookup);
  if (!paper || !lookupMatchesPaper(lookup, paper) || !canReadPaper(paper, readerFrom(req))) {
    throw new HttpError(404, "NOT_FOUND", "Paper not found.");
  }
  return paper;
}

router.get("/health", async (_req, res) => {
  if (!isDatabaseReady()) {
    return res.json({ ok: true, service: "DecoDoc API", database: false });
  }
  try {
    await getPool().query("select 1 as ok");
    res.json({ ok: true, service: "DecoDoc API", database: true });
  } catch (error) {
    console.error("Health check database failed:", error);
    res.status(503).json({ ok: false, service: "DecoDoc API", database: false });
  }
});

router.get("/me/usage", ensureAnonymousSession, async (req, res, next) => {
  try {
    res.json(await getUsageStatus(req));
  } catch (error) {
    next(error);
  }
});

async function nearestPublicPapers(
  embedding: number[],
  limit: number,
  excludeId?: string
): Promise<Array<Paper & { score: number }>> {
  const fromVector = await searchPublicByVector(embedding, limit, excludeId);
  if (fromVector) return fromVector;
  return rankPapers(embedding, await listPublicEmbeddedPapers(), excludeId, limit);
}

router.get("/search", searchLimiter, async (req, res, next) => {
  try {
    const q = z.string().trim().min(2).max(300).parse(req.query.q ?? "");
    const embedding = await embedText(q);
    res.json({ results: toSearchResults(await nearestPublicPapers(embedding, 12)) });
  } catch (error) {
    next(error);
  }
});

router.post("/analyze", ensureAnonymousSession, analyzeAccountLimiter, analyzeNetworkLimiter, checkAnalysisQuota, async (req, res, next) => {
  try {
    const body = analyzeSchema.parse(req.body);
    const outcome = await executeAnalysis({
      inputType: body.inputType,
      value: body.value,
      title: body.title,
      modelName: resolveRequestedModel(body.model, config.llmModel),
      asyncMode: body.async === true,
      auth: readerFrom(req),
    });
    if (outcome.status === "pending") {
      return res.status(202).json({ jobId: outcome.jobId, status: "queued" });
    }
    res.json({ paper: outcome.paper, analysis: outcome.analysis });
  } catch (error) {
    next(error);
  }
});

router.post("/upload-pdf", ensureAnonymousSession, analyzeAccountLimiter, analyzeNetworkLimiter, checkAnalysisQuota, upload.single("pdf"), async (req, res, next) => {
  try {
    if (!req.file) throw new HttpError(400, "PDF_REQUIRED", "PDF file is required.");
    const bytes = new Uint8Array(req.file.buffer);
    if (!isPdfBuffer(bytes)) throw new HttpError(400, "PDF_REQUIRED", "The upload is not a PDF.");

    const clientText = typeof req.body.text === "string" ? req.body.text : "";
    const text = await uploadText(bytes, clientText);
    if (text.length < MIN_PDF_TEXT_CHARS) {
      throw new HttpError(400, "PDF_TEXT_REQUIRED", PDF_NO_TEXT_MESSAGE);
    }

    const title = typeof req.body.title === "string" && req.body.title.trim()
      ? req.body.title.trim().slice(0, 300)
      : req.file.originalname.replace(/\.pdf$/i, "");
    const wantsAsync = req.body.async === "true" || req.body.async === true;
    const model = typeof req.body.model === "string" ? req.body.model : undefined;

    const outcome = await executeAnalysis({
      inputType: "pdf",
      value: text,
      title,
      modelName: resolveRequestedModel(model, config.llmModel),
      asyncMode: wantsAsync,
      auth: readerFrom(req),
    });
    if (outcome.status === "pending") {
      return res.status(202).json({ jobId: outcome.jobId, status: "queued" });
    }
    res.json({ paper: outcome.paper, analysis: outcome.analysis });
  } catch (error) {
    next(error);
  }
});

router.get("/jobs/:id", async (req, res, next) => {
  try {
    const job = await getAnalysisJob(String(req.params.id));
    if (!job) throw new HttpError(404, "NOT_FOUND", "Analysis job not found.");
    const paper = await getPaper(job.paperId);
    if (!paper || !canReadPaper(paper, readerFrom(req))) {
      throw new HttpError(404, "NOT_FOUND", "Analysis job not found.");
    }
    if (job.status === "done") {
      const loaded = await loadPaperForReader(paper);
      return res.json({ jobId: job.id, status: job.status, paper: loaded.paper, analysis: loaded.analysis });
    }
    if (job.status === "failed") {
      return res.json({ jobId: job.id, status: job.status, message: job.error ?? "Analysis failed." });
    }
    res.json({ jobId: job.id, status: job.status, stage: job.stage ?? (job.status === "queued" ? "queued" : undefined) });
  } catch (error) {
    next(error);
  }
});

router.get("/paper/:id", async (req, res, next) => {
  try {
    const paper = await readablePaper(req, String(req.params.id));
    res.json(await loadPaperForReader(paper));
  } catch (error) {
    next(error);
  }
});

/** The text the analysis was generated from, so its quotes can be shown in context. */
router.get("/paper/:id/source", async (req, res, next) => {
  try {
    const paper = await readablePaper(req, String(req.params.id));
    const source = await getPaperSource(paper.id);
    if (!source) throw new HttpError(404, "NO_SOURCE", "The source text for this paper was not kept.");
    res.setHeader("Cache-Control", "private, max-age=300");
    res.json(source);
  } catch (error) {
    next(error);
  }
});

const askSchema = z.object({
  question: z.string().trim().min(3, "Ask a slightly longer question.").max(MAX_QUESTION_CHARS),
});

router.post("/paper/:id/ask", paperToolsLimiter, async (req, res, next) => {
  try {
    const { question } = askSchema.parse(req.body);
    const paper = await readablePaper(req, String(req.params.id));
    const analysis = await getAnalysis(paper.id);
    const answer = await answerPaperQuestion(toPublicPaper(paper), question, analysis);
    res.json({ answer: answer.trim() });
  } catch (error) {
    next(error);
  }
});

/**
 * Puts the model's rows in the order the papers were requested, with our ids and titles. Rows are
 * matched by paper id; if the model mangled the ids, they are matched by position instead.
 */
export function alignComparisonRows(papers: Paper[], rows: ComparisonRow[]): ComparisonRow[] {
  const byId = new Map(rows.map((row) => [row.paperId, row]));
  const matched = papers.map((paper) => byId.get(paper.id));
  const aligned = matched.every(Boolean) ? matched : papers.map((_paper, index) => rows[index]);
  return papers.flatMap((paper, index) => {
    const row = aligned[index];
    return row ? [{ ...row, paperId: paper.id, title: paper.title }] : [];
  });
}

const compareSchema = z.object({
  paperIds: z
    .array(z.string().trim().min(1).max(200))
    .min(2, "Pick at least two papers to compare.")
    .max(4, "Compare up to four papers at a time."),
});

router.post("/papers/compare", paperToolsLimiter, async (req, res, next) => {
  try {
    const { paperIds } = compareSchema.parse(req.body);
    const unique = [...new Set(paperIds)];
    if (unique.length < 2) throw new HttpError(400, "VALIDATION_ERROR", "Pick at least two different papers.");
    const papers = await Promise.all(unique.map((id) => readablePaper(req, id)));
    const rows = await comparePapers(papers.map(toPublicPaper));
    res.json({ rows: alignComparisonRows(papers, rows) });
  } catch (error) {
    next(error);
  }
});

router.get("/similar/:id", async (req, res, next) => {
  try {
    const paper = await readablePaper(req, String(req.params.id));
    if (paper.visibility === "private") return res.json({ related: [] });
    const stored = await getPaperEmbedding(paper.id);
    const embedding = stored ?? (await embedText(`${paper.title}\n${paper.abstract}`.slice(0, 8_000)));
    const related = toRelated(await nearestPublicPapers(embedding, 8, paper.id), paper.year);
    res.json({ related });
  } catch (error) {
    next(error);
  }
});

router.get("/library/bookmarks", async (req, res, next) => {
  try {
    if (!req.authUser) throw new HttpError(401, "AUTH_REQUIRED", "Sign in required.");
    res.json({ bookmarks: await getUserBookmarks(req.authUser.id) });
  } catch (error) {
    next(error);
  }
});

router.put("/library/bookmarks/:paperId", async (req, res, next) => {
  try {
    if (!req.authUser) throw new HttpError(401, "AUTH_REQUIRED", "Sign in required.");
    const paper = await readablePaper(req, String(req.params.paperId));
    const bookmarked = await isBookmarked(req.authUser.id, paper.id);
    if (bookmarked) await removeBookmark(req.authUser.id, paper.id);
    else await addBookmark(req.authUser.id, paper.id);
    const bookmarks = await getUserBookmarks(req.authUser.id);
    res.json({ bookmarks, bookmarked: !bookmarked });
  } catch (error) {
    next(error);
  }
});

router.post("/library/bookmarks/sync", async (req, res, next) => {
  try {
    if (!req.authUser) throw new HttpError(401, "AUTH_REQUIRED", "Sign in required.");
    const { paperIds } = z.object({ paperIds: z.array(z.string().max(200)).max(200) }).parse(req.body);
    res.json({ bookmarks: await syncBookmarks(req.authUser.id, paperIds) });
  } catch (error) {
    next(error);
  }
});

// --- Study sync (signed-in users): spaced-repetition cards and notes ---

const MAX_SYNC_CARDS = 1000;
export const MAX_NOTE_CHARS = 20_000;

const isoDate = z.string().max(40).refine((value) => !Number.isNaN(Date.parse(value)), "Invalid date.");

export const reviewCardSchema = z
  .object({
    id: z.string().min(1).max(400),
    paperId: z.string().min(1).max(200),
    paperTitle: z.string().max(500),
    front: z.string().max(4_000),
    back: z.string().max(8_000),
    hint: z.string().max(2_000).optional(),
    ease: z.number().finite().min(1).max(10),
    interval: z.number().finite().min(0).max(36_500),
    reps: z.number().int().min(0).max(1_000_000),
    lapses: z.number().int().min(0).max(1_000_000),
    due: isoDate,
    addedAt: isoDate,
    lastReviewedAt: isoDate.optional(),
  })
  .strip()
  .refine((card) => card.id.startsWith(`${card.paperId}::`), "Card id does not belong to its paper.");

router.get("/review/cards", requireAuth, async (req, res, next) => {
  try {
    res.json({ cards: await getUserReviewCards(req.authUser!.id) });
  } catch (error) {
    next(error);
  }
});

router.post("/review/cards/sync", requireAuth, async (req, res, next) => {
  try {
    const { cards } = z.object({ cards: z.array(reviewCardSchema).max(MAX_SYNC_CARDS) }).parse(req.body);
    res.json({ cards: await mergeUserReviewCards(req.authUser!.id, cards) });
  } catch (error) {
    next(error);
  }
});

router.put("/review/cards/:cardId", requireAuth, async (req, res, next) => {
  try {
    const { card } = z.object({ card: reviewCardSchema }).parse(req.body);
    if (card.id !== String(req.params.cardId)) {
      throw new HttpError(400, "VALIDATION_ERROR", "Card id does not match the URL.");
    }
    const merged = await mergeUserReviewCards(req.authUser!.id, [card]);
    res.json({ card: merged.find((item) => item.id === card.id) ?? card });
  } catch (error) {
    next(error);
  }
});

router.delete("/review/paper/:paperId", requireAuth, async (req, res, next) => {
  try {
    const removed = await deleteUserReviewCardsForPaper(req.authUser!.id, String(req.params.paperId));
    res.json({ removed });
  } catch (error) {
    next(error);
  }
});

router.get("/library/notes", requireAuth, async (req, res, next) => {
  try {
    res.json({ notes: await getUserNotes(req.authUser!.id) });
  } catch (error) {
    next(error);
  }
});

router.put("/library/notes/:paperId", requireAuth, async (req, res, next) => {
  try {
    const { note } = z.object({ note: z.string().max(MAX_NOTE_CHARS) }).parse(req.body);
    const paper = await readablePaper(req, String(req.params.paperId));
    await saveUserNote(req.authUser!.id, paper.id, note);
    res.json({ paperId: paper.id, note: note.trim() ? note : "" });
  } catch (error) {
    next(error);
  }
});

export const MAX_TAGS_PER_PAPER = 12;
export const MAX_TAG_CHARS = 32;

/** Trimmed, de-duplicated (case-insensitive) tags in their given order. */
export function normalizeTags(tags: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of tags) {
    const tag = raw.replace(/\s+/g, " ").trim();
    const key = tag.toLowerCase();
    if (!tag || seen.has(key)) continue;
    seen.add(key);
    out.push(tag);
  }
  return out;
}

const tagsSchema = z.object({
  tags: z
    .array(z.string().max(MAX_TAG_CHARS, `Tags are limited to ${MAX_TAG_CHARS} characters.`))
    .max(MAX_TAGS_PER_PAPER * 2)
    .transform(normalizeTags)
    .refine((tags) => tags.length <= MAX_TAGS_PER_PAPER, `A paper can have at most ${MAX_TAGS_PER_PAPER} tags.`),
});

router.get("/library/tags", requireAuth, async (req, res, next) => {
  try {
    res.json({ tags: await getUserTags(req.authUser!.id) });
  } catch (error) {
    next(error);
  }
});

router.put("/library/tags/:paperId", requireAuth, async (req, res, next) => {
  try {
    const { tags } = tagsSchema.parse(req.body);
    const paper = await readablePaper(req, String(req.params.paperId));
    await saveUserTags(req.authUser!.id, paper.id, tags);
    res.json({ paperId: paper.id, tags });
  } catch (error) {
    next(error);
  }
});
