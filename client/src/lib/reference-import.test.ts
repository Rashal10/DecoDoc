import { describe, expect, it } from "vitest";
import { analysisInputFor, detectFormat, latexToText, parseReferences } from "./reference-import";

const BIB = String.raw`
@string{nips = "Advances in Neural Information Processing Systems"}
@comment{Exported by Zotero}
@inproceedings{vaswani2017attention,
  title     = {Attention Is All You Need},
  author    = {Vaswani, Ashish and Shazeer, Noam and {Google Brain} and others},
  booktitle = nips,
  year      = 2017,
  eprint    = {1706.03762},
  archivePrefix = {arXiv},
}
@article{godel1931,
  title = "{\"U}ber formal unentscheidbare S{\"a}tze der {P}rincipia {M}athematica",
  author = {G{\"o}del, Kurt},
  journal = {Monatshefte f\"{u}r Mathematik und Physik},
  doi = {https://doi.org/10.1007/BF01700692},
  year = {1931},
}
@misc{dup, title={Attention is all you need}, eprint={1706.03762v5}, archivePrefix={arXiv}}
@misc{notitle, author={Nobody}}
`;

const RIS = `TY  - JOUR
TI  - BERT: Pre-training of Deep Bidirectional Transformers
AU  - Devlin, Jacob
AU  - Chang, Ming-Wei
PY  - 2019///
UR  - http://arxiv.org/abs/1810.04805v2
AB  - We introduce a new language representation model called BERT,
      which stands for Bidirectional Encoder Representations.
ER  - 

TY  - JOUR
TI  - Highly accurate protein structure prediction with AlphaFold
AU  - Jumper, John
DA  - 2021/07/15
T2  - Nature
DO  - 10.1038/s41586-021-03819-2
ER  - 
`;

const CSL = JSON.stringify([
  {
    type: "article",
    title: "Segment Anything",
    author: [{ family: "Kirillov", given: "Alexander" }, { literal: "Meta AI" }],
    issued: { "date-parts": [[2023, 4, 5]] },
    DOI: "10.48550/arXiv.2304.02643",
    URL: "http://arxiv.org/abs/2304.02643",
  },
  { type: "book", title: "A book with nothing to fetch", issued: { raw: "1999" } },
]);

describe("reference import", () => {
  it("detects the format from the name or the content", () => {
    expect(detectFormat("@article{x,}", "lib.bib")).toBe("bibtex");
    expect(detectFormat("TY  - JOUR\nER  - ")).toBe("ris");
    expect(detectFormat("[]")).toBe("csl-json");
    expect(() => detectFormat("hello")).toThrow(/BibTeX, RIS or CSL JSON/);
  });

  it("reads BibTeX with @string, accents, 'Family, Given' names and arXiv eprints", () => {
    const refs = parseReferences(BIB, "My Library.bib");
    expect(refs).toHaveLength(2); // the duplicate arXiv id and the untitled entry are dropped
    expect(refs[0]).toMatchObject({
      id: "arxiv:1706.03762",
      title: "Attention Is All You Need",
      authors: ["Ashish Vaswani", "Noam Shazeer", "Google Brain"],
      year: 2017,
      venue: "Advances in Neural Information Processing Systems",
      arxivId: "1706.03762",
    });
    expect(refs[1]).toMatchObject({
      id: "doi:10.1007/bf01700692",
      title: "Über formal unentscheidbare Sätze der Principia Mathematica",
      authors: ["Kurt Gödel"],
      venue: "Monatshefte für Mathematik und Physik",
      doi: "10.1007/bf01700692",
      year: 1931,
    });
  });

  it("reads RIS with continuation lines and arXiv URLs", () => {
    const refs = parseReferences(RIS, "export.ris");
    expect(refs.map((r) => r.id)).toEqual(["arxiv:1810.04805", "doi:10.1038/s41586-021-03819-2"]);
    expect(refs[0]!.authors).toEqual(["Jacob Devlin", "Ming-Wei Chang"]);
    expect(refs[0]!.abstract).toBe(
      "We introduce a new language representation model called BERT, which stands for Bidirectional Encoder Representations."
    );
    expect(refs[1]).toMatchObject({ year: 2021, venue: "Nature" });
  });

  it("reads CSL JSON and prefers arXiv over arXiv DOIs", () => {
    const refs = parseReferences(CSL, "export.json");
    expect(refs[0]).toMatchObject({ id: "arxiv:2304.02643", authors: ["Alexander Kirillov", "Meta AI"], year: 2023 });
    expect(refs[0]!.doi).toBeUndefined();
    expect(refs[1]).toMatchObject({ id: "title:a book with nothing to fetch", year: 1999 });
  });

  it("picks what to analyze from: arXiv, then DOI, then a long abstract", () => {
    const [bert, alphafold] = parseReferences(RIS);
    expect(analysisInputFor(bert!)).toEqual({ mode: "arxiv", value: "1810.04805" });
    expect(analysisInputFor(alphafold!)).toEqual({ mode: "doi", value: "10.1038/s41586-021-03819-2" });
    expect(analysisInputFor({ id: "t", title: "T", authors: [], abstract: "short" })).toBeNull();
  });

  it("strips common LaTeX", () => {
    expect(latexToText(String.raw`\emph{Deep} learning for {NLP} \& more -- 50\%`)).toBe("Deep learning for NLP & more – 50%");
    expect(latexToText(String.raw`Erd\H{o}s and Pe\~na and \'{E}cole`)).toBe("Erdős and Peña and École");
    expect(latexToText(String.raw`The {\TeX}book on {$\alpha$}-decay`)).toBe("The TeXbook on $alpha$-decay");
  });
});
