import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import type { Paper } from "@decodoc/shared";
import { enrichSemanticScholar } from "./sources";

const deepSeek: Paper = {
  id: "arxiv:2412.19437",
  title: "DeepSeek-V3 Technical Report",
  authors: ["DeepSeek-AI"],
  abstract: "We present DeepSeek-V3, a strong Mixture-of-Experts language model.",
  arxivId: "2412.19437",
  year: 2024
};

describe("enrichSemanticScholar", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        json: async () => ({
          title: "Nonlinear Optimal Control of Electron Dynamics within Hartree-Fock Theory",
          abstract: "Wrong abstract",
          authors: [{ name: "Harish S. Bhat" }],
          year: 2024,
          externalIds: { ArXiv: "2403.12345" }
        })
      }))
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("does not call Semantic Scholar for arXiv papers", async () => {
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockClear();
    const enriched = await enrichSemanticScholar(deepSeek);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(enriched).toEqual(deepSeek);
  });

  it("does not replace DOI title/abstract when Semantic Scholar returns a different paper", async () => {
    const crossrefPaper: Paper = {
      id: "doi:10.5555/example",
      title: "DeepSeek-V3 Technical Report",
      authors: ["DeepSeek-AI"],
      abstract: "We present DeepSeek-V3.",
      doi: "10.5555/example",
      year: 2024
    };
    const enriched = await enrichSemanticScholar(crossrefPaper);
    expect(enriched.title).toBe(crossrefPaper.title);
    expect(enriched.abstract).toBe(crossrefPaper.abstract);
    expect(enriched.authors).toEqual(crossrefPaper.authors);
  });
});

describe("detectPaperIdentifiers", () => {
  it("reads the arXiv stamp from an uploaded PDF's first page", async () => {
    const { detectPaperIdentifiers } = await import("./sources");
    const text = "arXiv:1706.03762v7 [cs.CL] 2 Aug 2023\nAttention Is All You Need\nAshish Vaswani";
    expect(detectPaperIdentifiers(text)).toEqual({ arxivId: "1706.03762" });
  });

  it("reads a DOI and trims trailing punctuation", async () => {
    const { detectPaperIdentifiers } = await import("./sources");
    expect(detectPaperIdentifiers("Published in Nature. https://doi.org/10.1038/S41586-021-03819-2.")).toEqual({
      doi: "10.1038/s41586-021-03819-2",
    });
  });

  it("ignores identifiers that only appear in the reference list", async () => {
    const { detectPaperIdentifiers } = await import("./sources");
    const text = `${"Body text. ".repeat(500)}\nReferences\n[1] arXiv:1512.03385`;
    expect(detectPaperIdentifiers(text)).toEqual({});
  });
});
