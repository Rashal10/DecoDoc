import type { AnalyzeResponse, EvidenceQuote, Paper } from "@decodoc/shared";
import { sectionToMarkdown, toAnalysisExport } from "@decodoc/shared";
import { slugify } from "./app-utils";

function notesToMarkdown(note?: string): string {
  return note?.trim() ? `\n## My Notes\n${note.trim()}\n` : "";
}

export function analysisToMarkdown(result: AnalyzeResponse, note?: string): string {
  const a = result.analysis;
  return `# ${result.paper.title}

**Authors:** ${result.paper.authors.join(", ")}
**Year:** ${result.paper.year ?? "N/A"} | **Venue:** ${result.paper.venue ?? "N/A"}

> ${a.headline}

## TL;DR
${a.tldr}

${sectionToMarkdown("Core Problem", a.problem)}
${sectionToMarkdown("Novelty", a.novelty)}
${sectionToMarkdown("Method", a.method)}
${sectionToMarkdown("Results", a.results)}
${sectionToMarkdown("Limitations", a.limitations)}
${sectionToMarkdown("Verdict", a.verdict)}
${sectionToMarkdown("Research Impact", a.researchImpact)}
${sectionToMarkdown("Industry Relevance", a.industryRelevance)}

## Scores
- Difficulty: ${a.difficulty}/100
- Hype: ${a.hypeScore}/100
- Impact: ${a.impactScore}/100
- Industry: ${a.industryScore}/100
- Reproducibility: ${a.reproducibilityScore}/100
- Reading Time: ${a.readingTimeMinutes} min

## Explain It
- **ELI5:** ${a.eli5.eli5}
- **Age 12:** ${a.eli5.eli12}
- **Undergrad:** ${a.eli5.eliUndergrad}
- **PhD:** ${a.eli5.eliPhD}

## Hype vs Substance
${a.hypeClaims.map((c) => `- **${c.claim}** (${c.hypeLevel}): ${c.realityCheck}`).join("\n")}

## Research Gaps
${a.gaps.gaps.map((g) => `### ${g.title} (${g.category} · ${g.difficulty})
**The gap:** ${g.description}
**Evidence:** ${g.evidence || "N/A"}
**Opportunity:** ${g.opportunity}
**Impact:** ${g.impact || "N/A"}`).join("\n\n")}

## Open Questions
${a.gaps.openQuestions.map((q) => `- ${q}`).join("\n")}

## Future Directions
${a.gaps.futureDirections.map((d) => `- **${d.title}:** ${d.description}`).join("\n")}

## Interview Q&A
${a.interviewQA.map((qa) => `**Q:** ${qa.question}\n**A:** ${qa.answer}`).join("\n\n")}

## Learning Roadmap
${a.roadmap.map((node, i) => `${i + 1}. **${node.title}** (${node.difficulty}) — ${node.description}`).join("\n")}

## Genealogy — Ancestors
${a.genealogy.ancestors.map((e) => `- **${e.title}** (${e.year}): ${e.contribution}`).join("\n")}

## Genealogy — Descendants
${a.genealogy.descendants.map((e) => `- **${e.title}** (${e.year}): ${e.contribution}`).join("\n")}

## Flashcards
${a.flashcards.map((c) => `- **${c.front}**${c.hint ? ` _(hint: ${c.hint})_` : ""} → ${c.back}`).join("\n")}

## Quiz
${a.quiz.map((q) => `**Q:** ${q.question}\n**A:** ${q.answer}`).join("\n\n")}

## For Students
- **Beginner:** ${a.student.beginner}
- **Intermediate:** ${a.student.intermediate}
- **Research:** ${a.student.research}
- **Prerequisites:** ${a.student.prerequisites.join(", ")}
${notesToMarkdown(note)}`;
}

function downloadBlob(content: string, type: string, filename: string) {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
}

export function downloadAnalysisJson(result: AnalyzeResponse) {
  downloadBlob(
    JSON.stringify(toAnalysisExport(result), null, 2),
    "application/json",
    `${slugify(result.paper.title)}-decodoc.json`
  );
}

export function downloadAnalysisMarkdown(result: AnalyzeResponse, note?: string) {
  downloadBlob(analysisToMarkdown(result, note), "text/markdown", `${slugify(result.paper.title)}-analysis.md`);
}

export function downloadTextFile(content: string, filename: string, type = "text/plain") {
  downloadBlob(content, type, filename);
}

// --- Anki ---

function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** One Anki field: HTML-escaped, no tabs, line breaks as <br>. */
function ankiField(text: string): string {
  return escapeHtml(text.replace(/\t/g, " ").trim()).replace(/\r?\n/g, "<br>");
}

function ankiTag(text: string): string {
  return text.trim().replace(/\s+/g, "_").replace(/[^\p{L}\p{N}_:-]/gu, "");
}

function sourceLine(evidence?: EvidenceQuote): string {
  if (!evidence) return "";
  const where = evidence.page ? `p. ${evidence.page}` : "abstract";
  return `<br><br><small>Source (${where}): “${ankiField(evidence.quote.replace(/\s+/g, " "))}”</small>`;
}

/**
 * The flashcards as an Anki import file (File > Import in Anki 2.1.55+): tab-separated Basic notes
 * with the deck, note type and tags set by the file's header lines.
 */
export function flashcardsToAnki(result: AnalyzeResponse): string {
  const deck = `DecoDoc::${result.paper.title.replace(/::/g, ":").replace(/[\t\r\n]/g, " ").trim()}`;
  const header = ["#separator:tab", "#html:true", "#notetype:Basic", `#deck:${deck}`, "#tags column:3"];
  const rows = result.analysis.flashcards
    .filter((card) => card.front.trim() && card.back.trim())
    .map((card) => {
      const front = ankiField(card.front) + (card.hint ? `<br><br><i>Hint: ${ankiField(card.hint)}</i>` : "");
      const back = ankiField(card.back) + sourceLine(card.evidence);
      const tags = ["DecoDoc", ankiTag(card.category), ankiTag(card.difficulty)].filter(Boolean).join(" ");
      return `${front}\t${back}\t${tags}`;
    });
  return `${[...header, ...rows].join("\n")}\n`;
}

export function downloadAnkiDeck(result: AnalyzeResponse) {
  downloadBlob(flashcardsToAnki(result), "text/plain;charset=utf-8", `${slugify(result.paper.title)}-anki.txt`);
}

// --- BibTeX ---

const BIBTEX_SPECIALS: Record<string, string> = { "&": "\\&", "%": "\\%", $: "\\$", "#": "\\#", _: "\\_" };

function bibValue(text: string): string {
  return text.replace(/[{}]/g, "").replace(/[&%$#_]/g, (c) => BIBTEX_SPECIALS[c] ?? c).replace(/\s+/g, " ").trim();
}

function asciiWord(text: string): string {
  return text.normalize("NFKD").replace(/\p{M}/gu, "").replace(/[^A-Za-z0-9]/g, "");
}

/** e.g. vaswani2017attention: first author's family name, year, first real word of the title. */
export function bibtexKey(paper: Paper): string {
  const first = paper.authors.find((a) => a && a !== "Unknown") ?? "anon";
  const family = asciiWord(first.includes(",") ? first.split(",")[0]! : first.trim().split(/\s+/).pop() ?? first).toLowerCase();
  const stop = new Set(["a", "an", "the", "on", "of", "for", "in", "and", "to", "with"]);
  const word = paper.title.split(/\s+/).map(asciiWord).find((w) => w && !stop.has(w.toLowerCase()))?.toLowerCase() ?? "paper";
  return `${family || "anon"}${paper.year ?? ""}${word}`;
}

export function paperToBibtex(paper: Paper): string {
  const fields: Array<[string, string | undefined]> = [
    // Double braces keep the title's capitalization in most styles.
    ["title", `{${bibValue(paper.title)}}`],
    ["author", paper.authors.filter((a) => a && a !== "Unknown").map(bibValue).join(" and ") || undefined],
    ["year", paper.year ? String(paper.year) : undefined],
  ];
  let type = "misc";
  if (paper.arxivId) {
    fields.push(["eprint", paper.arxivId], ["archivePrefix", "arXiv"]);
  }
  if (paper.doi) {
    fields.push(["doi", paper.doi]);
    if (paper.venue && paper.venue !== "Uploaded PDF") {
      type = "article";
      fields.push(["journal", bibValue(paper.venue)]);
    }
  }
  const url = paper.url ?? (paper.arxivId ? `https://arxiv.org/abs/${paper.arxivId}` : paper.doi ? `https://doi.org/${paper.doi}` : undefined);
  fields.push(["url", url]);
  const body = fields
    .filter((field): field is [string, string] => Boolean(field[1]))
    .map(([name, value]) => `  ${name} = {${value}}`)
    .join(",\n");
  return `@${type}{${bibtexKey(paper)},\n${body}\n}\n`;
}

/** Several papers in one .bib file, with keys made unique (vaswani2017attention, vaswani2017attentionb). */
export function papersToBibtex(papers: Paper[]): string {
  const used = new Map<string, number>();
  return papers
    .map((paper) => {
      const key = bibtexKey(paper);
      const n = used.get(key) ?? 0;
      used.set(key, n + 1);
      const entry = paperToBibtex(paper);
      return n === 0 ? entry : entry.replace(`{${key},`, `{${key}${String.fromCharCode(97 + n)},`);
    })
    .join("\n");
}

export function downloadBibtex(papers: Paper[], filename: string) {
  downloadBlob(papersToBibtex(papers), "application/x-bibtex;charset=utf-8", filename);
}
