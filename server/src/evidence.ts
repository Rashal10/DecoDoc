import type { Analysis, EvidenceQuote, EvidenceSection, PaperSource } from "@decodoc/shared";
import { EVIDENCE_SECTIONS } from "@decodoc/shared";

/** Separates pages in extracted PDF text. Form feed survives whitespace cleanup and the LLM ignores it. */
export const PAGE_BREAK = "\f";

const MIN_QUOTE_TOKENS = 5;
const MAX_QUOTE_TOKENS = 80;
/** Share of the quote's words that must appear, in a window of the same length, for a fuzzy match. */
const FUZZY_THRESHOLD = 0.85;
const MAX_QUOTES_PER_SECTION = 3;

type Token = { word: string; start: number; end: number };

const LIGATURES: Record<string, string> = { "ﬀ": "ff", "ﬁ": "fi", "ﬂ": "fl", "ﬃ": "ffi", "ﬄ": "ffl" };

/**
 * Words with their character offsets in the original text. PDF quirks are evened out so a quote
 * the model copied still matches: ligatures, accents, and words hyphenated across a line break.
 */
function tokenize(text: string): Token[] {
  const tokens: Token[] = [];
  const re = /[\p{L}\p{N}ﬀ-ﬄ]+/gu;
  let match: RegExpExecArray | null;
  while ((match = re.exec(text))) {
    const word = match[0]
      .replace(/[ﬀ-ﬄ]/g, (c) => LIGATURES[c] ?? c)
      .normalize("NFKD")
      .replace(/\p{M}/gu, "")
      .toLowerCase();
    const start = match.index;
    const end = start + match[0].length;
    const previous = tokens[tokens.length - 1];
    // "transduc-\ntion" -> "transduction"
    if (previous && /^-\s*\n\s*$/.test(text.slice(previous.end, start))) {
      previous.word += word;
      previous.end = end;
      continue;
    }
    tokens.push({ word, start, end });
  }
  return tokens;
}

function exactIndex(page: Token[], quote: string[]): number {
  outer: for (let i = 0; i + quote.length <= page.length; i++) {
    for (let j = 0; j < quote.length; j++) {
      if (page[i + j]!.word !== quote[j]) continue outer;
    }
    return i;
  }
  return -1;
}

/** Best window of the quote's length by word overlap (multiset), for quotes with small copy errors. */
function fuzzyIndex(page: Token[], quote: string[]): { index: number; score: number } {
  const want = new Map<string, number>();
  for (const w of quote) want.set(w, (want.get(w) ?? 0) + 1);
  const have = new Map<string, number>();
  let overlap = 0;
  const add = (w: string) => {
    const n = (have.get(w) ?? 0) + 1;
    have.set(w, n);
    if (n <= (want.get(w) ?? 0)) overlap++;
  };
  const remove = (w: string) => {
    const n = have.get(w) ?? 0;
    if (n <= (want.get(w) ?? 0)) overlap--;
    have.set(w, n - 1);
  };
  let best = { index: -1, score: 0 };
  for (let i = 0; i < page.length; i++) {
    add(page[i]!.word);
    if (i >= quote.length) remove(page[i - quote.length]!.word);
    if (i >= quote.length - 1) {
      const score = overlap / quote.length;
      // Anchor on the first and last word so the window lines up with the quote itself.
      const start = i - quote.length + 1;
      if (score > best.score && page[start]!.word === quote[0] && page[i]!.word === quote[quote.length - 1]) {
        best = { index: start, score };
      }
    }
  }
  return best;
}

/**
 * Finds a quote in the paper. Returns the passage exactly as it appears in the source (so the client
 * can highlight it) and its 1-based page, or null when the paper does not contain it.
 */
export function locateQuote(quote: string, source: PaperSource, pageTokens?: Token[][]): EvidenceQuote | null {
  const words = tokenize(quote).map((t) => t.word);
  if (words.length < MIN_QUOTE_TOKENS || words.length > MAX_QUOTE_TOKENS) return null;
  const tokensByPage = pageTokens ?? source.pages.map(tokenize);

  let found: { page: number; index: number } | null = null;
  for (let p = 0; p < tokensByPage.length && !found; p++) {
    const index = exactIndex(tokensByPage[p]!, words);
    if (index >= 0) found = { page: p, index };
  }
  if (!found) {
    let best = { page: -1, index: -1, score: 0 };
    for (let p = 0; p < tokensByPage.length; p++) {
      const result = fuzzyIndex(tokensByPage[p]!, words);
      if (result.score > best.score) best = { page: p, ...result };
    }
    if (best.score >= FUZZY_THRESHOLD) found = { page: best.page, index: best.index };
  }
  if (!found) return null;

  const tokens = tokensByPage[found.page]!;
  const first = tokens[found.index]!;
  const last = tokens[found.index + words.length - 1]!;
  const text = source.pages[found.page]!.slice(first.start, last.end);
  return source.kind === "pdf" ? { quote: text, page: found.page + 1 } : { quote: text };
}

function asQuoteText(value: unknown): string | null {
  if (typeof value === "string") return value;
  if (value && typeof value === "object" && typeof (value as { quote?: unknown }).quote === "string") {
    return (value as { quote: string }).quote;
  }
  return null;
}

/**
 * Keeps only the quotes that really are in the paper, each pointing at its page. Applied to the
 * per-section evidence and to each flashcard's supporting quote.
 */
export function groundEvidence(analysis: Analysis, source: PaperSource | null): Analysis {
  if (!source || source.pages.every((page) => !page.trim())) {
    const { evidence: _dropped, ...rest } = analysis;
    return { ...rest, flashcards: analysis.flashcards.map(({ evidence: _e, ...card }) => card) };
  }
  const tokensByPage = source.pages.map(tokenize);
  const locate = (value: unknown) => {
    const text = asQuoteText(value);
    return text ? locateQuote(text, source, tokensByPage) : null;
  };

  const evidence: Partial<Record<EvidenceSection, EvidenceQuote[]>> = {};
  const raw = (analysis.evidence ?? {}) as Record<string, unknown>;
  for (const section of EVIDENCE_SECTIONS) {
    const items = Array.isArray(raw[section]) ? (raw[section] as unknown[]) : [];
    const seen = new Set<string>();
    const located: EvidenceQuote[] = [];
    for (const item of items) {
      const quote = locate(item);
      if (!quote || seen.has(quote.quote)) continue;
      seen.add(quote.quote);
      located.push(quote);
      if (located.length >= MAX_QUOTES_PER_SECTION) break;
    }
    if (located.length) evidence[section] = located;
  }

  const flashcards = analysis.flashcards.map(({ evidence: cardEvidence, ...card }) => {
    const quote = locate(cardEvidence);
    return quote ? { ...card, evidence: quote } : card;
  });

  const { evidence: _raw, ...rest } = analysis;
  return Object.keys(evidence).length ? { ...rest, flashcards, evidence } : { ...rest, flashcards };
}

/**
 * Removes control characters PDFs sometimes contain (NUL in particular, which Postgres refuses in
 * JSON). Newlines, tabs and page breaks are kept.
 */
export function cleanSourceText(text: string): string {
  // eslint-disable-next-line no-control-regex
  return text.replace(/[\u0000-\u0008\u000B\u000E-\u001F\u007F]/g, "");
}

/** Splits extracted PDF text into pages. Text without page breaks is one page. */
export function splitPages(text: string): string[] {
  return cleanSourceText(text)
    .split(PAGE_BREAK)
    .map((page) => page.trim())
    .filter(Boolean);
}
