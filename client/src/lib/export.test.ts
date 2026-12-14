import { describe, expect, it } from "vitest";
import type { AnalyzeResponse, Paper } from "@decodoc/shared";
import { bibtexKey, flashcardsToAnki, papersToBibtex, paperToBibtex } from "./export";

const paper: Paper = {
  id: "arxiv:1706.03762",
  title: "Attention Is All You Need",
  authors: ["Ashish Vaswani", "Noam Shazeer"],
  abstract: "",
  year: 2017,
  arxivId: "1706.03762",
  url: "https://arxiv.org/abs/1706.03762",
} as Paper;

describe("BibTeX", () => {
  it("builds a conventional key and an arXiv entry", () => {
    expect(bibtexKey(paper)).toBe("vaswani2017attention");
    const bib = paperToBibtex(paper);
    expect(bib).toMatch(/^@misc\{vaswani2017attention,\n/);
    expect(bib).toContain("  title = {{Attention Is All You Need}}");
    expect(bib).toContain("  author = {Ashish Vaswani and Noam Shazeer}");
    expect(bib).toContain("  eprint = {1706.03762}");
    expect(bib).toContain("  archivePrefix = {arXiv}");
  });

  it("escapes LaTeX specials, handles 'Family, Given' and accents, and types journal papers as articles", () => {
    const journal = {
      ...paper,
      arxivId: undefined,
      url: undefined,
      title: "The R&D of 100% {Bracey} Models",
      authors: ["Gödel, Kurt"],
      doi: "10.1000/xyz",
      venue: "Nature",
    } as Paper;
    expect(bibtexKey(journal)).toBe("godel2017rd");
    const bib = paperToBibtex(journal);
    expect(bib).toMatch(/^@article\{/);
    expect(bib).toContain("title = {{The R\\&D of 100\\% Bracey Models}}");
    expect(bib).toContain("journal = {Nature}");
    expect(bib).toContain("url = {https://doi.org/10.1000/xyz}");
  });

  it("makes keys unique across a library export", () => {
    const bib = papersToBibtex([paper, paper, paper]);
    expect(bib).toContain("{vaswani2017attention,");
    expect(bib).toContain("{vaswani2017attentionb,");
    expect(bib).toContain("{vaswani2017attentionc,");
  });
});

describe("Anki export", () => {
  it("writes a tab-separated deck with headers, escaped HTML and the source quote", () => {
    const result = {
      paper,
      analysis: {
        flashcards: [
          {
            front: "What does <attention> replace?",
            back: "Recurrence\tand convolution\nentirely.",
            hint: "Look at the title",
            category: "core concept",
            difficulty: "easy",
            evidence: { quote: "dispensing with recurrence\nand convolutions", page: 1 },
          },
          { front: " ", back: "skipped: empty front", category: "x", difficulty: "easy" },
        ],
      },
    } as unknown as AnalyzeResponse;
    const lines = flashcardsToAnki(result).trimEnd().split("\n");
    expect(lines.slice(0, 5)).toEqual([
      "#separator:tab",
      "#html:true",
      "#notetype:Basic",
      "#deck:DecoDoc::Attention Is All You Need",
      "#tags column:3",
    ]);
    expect(lines).toHaveLength(6);
    const [front, back, tags] = lines[5]!.split("\t");
    expect(front).toBe("What does &lt;attention&gt; replace?<br><br><i>Hint: Look at the title</i>");
    expect(back).toContain("Recurrence and convolution<br>entirely.");
    expect(back).toContain("Source (p. 1): “dispensing with recurrence and convolutions”");
    expect(tags).toBe("DecoDoc core_concept easy");
  });
});
