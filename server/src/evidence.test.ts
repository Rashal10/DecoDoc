import type { Analysis, PaperSource } from "@decodoc/shared";
import { describe, expect, it } from "vitest";
import { groundEvidence, locateQuote, splitPages } from "./evidence";

const pdf: PaperSource = {
  kind: "pdf",
  pages: [
    "Attention Is All You Need\nThe dominant sequence transduc-\ntion models are based on complex recurrent or convolutional neural networks.",
    "We propose a new simple network architecture, the Transformer, based solely on attention mechanisms, dispensing with recurrence and convolutions entirely.",
    "Our model achieves 28.4 BLEU on the WMT 2014 English-to-German translation task, improving over the existing best results.",
  ],
};

describe("locateQuote", () => {
  it("finds an exact quote and reports the page and the source's own text", () => {
    const found = locateQuote("based solely on attention mechanisms, dispensing with recurrence and convolutions", pdf);
    expect(found).toEqual({
      quote: "based solely on attention mechanisms, dispensing with recurrence and convolutions",
      page: 2,
    });
  });

  it("matches across PDF line-break hyphenation and ignores case and punctuation", () => {
    const found = locateQuote("The dominant sequence transduction models are based on complex recurrent", pdf);
    expect(found?.page).toBe(1);
    expect(found?.quote).toBe("The dominant sequence transduc-\ntion models are based on complex recurrent");
  });

  it("tolerates a small copy error in the middle of a quote", () => {
    const found = locateQuote("Our model achieves 28.4 BLEU on the WMT 2014 English to German translation task", pdf);
    expect(found?.page).toBe(3);
  });

  it("rejects quotes that are not in the paper", () => {
    expect(locateQuote("Our model achieves 41.8 BLEU on the WMT 2014 English-to-French task with eight GPUs", pdf)).toBeNull();
  });

  it("rejects quotes too short to be meaningful", () => {
    expect(locateQuote("the Transformer", pdf)).toBeNull();
  });

  it("omits the page for abstract-only sources", () => {
    const abstract: PaperSource = { kind: "abstract", pages: [pdf.pages[1]!] };
    expect(locateQuote("a new simple network architecture, the Transformer", abstract)).toEqual({
      quote: "a new simple network architecture, the Transformer",
    });
  });
});

describe("groundEvidence", () => {
  const base = {
    flashcards: [
      { front: "Q1", back: "A1", category: "Core Concepts", difficulty: "Easy", evidence: { quote: "dispensing with recurrence and convolutions entirely" } },
      { front: "Q2", back: "A2", category: "Results", difficulty: "Hard", evidence: "achieves 99.9 BLEU on every benchmark ever made" },
    ],
    evidence: {
      method: ["based solely on attention mechanisms, dispensing with recurrence", "a quote the model made up about sparse mixture of experts routing"],
      results: [{ quote: "Our model achieves 28.4 BLEU on the WMT 2014" }],
    },
  } as unknown as Analysis;

  it("keeps located quotes with pages and drops invented ones", () => {
    const grounded = groundEvidence(base, pdf);
    expect(grounded.evidence?.method).toEqual([
      { quote: "based solely on attention mechanisms, dispensing with recurrence", page: 2 },
    ]);
    expect(grounded.evidence?.results?.[0]?.page).toBe(3);
    expect(grounded.flashcards[0]?.evidence).toEqual({ quote: "dispensing with recurrence and convolutions entirely", page: 2 });
    expect(grounded.flashcards[1]).not.toHaveProperty("evidence");
  });

  it("removes all evidence when there is no source text", () => {
    const grounded = groundEvidence(base, null);
    expect(grounded).not.toHaveProperty("evidence");
    expect(grounded.flashcards.every((card) => !("evidence" in card))).toBe(true);
  });
});

describe("splitPages", () => {
  it("splits on form feeds and drops empty pages", () => {
    expect(splitPages("one\n\f\ntwo\f\f three ")).toEqual(["one", "two", "three"]);
  });

  it("removes NUL and other control characters but keeps newlines and tabs", () => {
    expect(splitPages("a\u0000b\tc\nd\u0007e")).toEqual(["ab\tc\nde"]);
  });
});
