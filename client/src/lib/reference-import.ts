/**
 * Reads a reference-manager export (Zotero, Mendeley, Paperpile, EndNote, Google Scholar) into a
 * plain list DecoDoc can analyze from: BibTeX (.bib), RIS (.ris) and CSL JSON (.json) are supported,
 * which covers Zotero's "Export Collection…" formats. Parsing happens in the browser; nothing is uploaded.
 */

export type ImportedReference = {
  /** Stable id: DOI or arXiv id when present, otherwise the title, so re-importing does not duplicate. */
  id: string;
  title: string;
  authors: string[];
  year?: number;
  venue?: string;
  doi?: string;
  arxivId?: string;
  url?: string;
  abstract?: string;
};

export type ImportFormat = "bibtex" | "ris" | "csl-json";

export class ImportError extends Error {}

const ARXIV_ID = /(\d{4}\.\d{4,5})(v\d+)?/;
const DOI = /\b(10\.\d{4,9}\/[^\s"<>{}]+)/i;

function clean(text: string | undefined): string {
  return (text ?? "").replace(/\s+/g, " ").trim();
}

function cleanDoi(value: string | undefined): string | undefined {
  const match = value?.match(DOI);
  return match?.[1]?.replace(/[.,;]+$/, "");
}

function arxivFrom(...values: Array<string | undefined>): string | undefined {
  for (const value of values) {
    if (!value) continue;
    // arXiv DOIs (10.48550/arXiv.1706.03762) and URLs carry the id too.
    if (/arxiv/i.test(value) || /^\s*\d{4}\.\d{4,5}(v\d+)?\s*$/.test(value)) {
      const match = value.match(ARXIV_ID);
      if (match?.[1]) return match[1];
    }
  }
  return undefined;
}

function yearFrom(value: string | number | undefined): number | undefined {
  const match = String(value ?? "").match(/\b(1[5-9]\d\d|20\d\d|21\d\d)\b/);
  return match ? Number(match[1]) : undefined;
}

function finish(ref: Omit<ImportedReference, "id">): ImportedReference | null {
  const title = clean(ref.title);
  if (!title) return null;
  const doi = ref.doi && !/^10\.48550\/arxiv/i.test(ref.doi) ? ref.doi.toLowerCase() : undefined;
  const id = ref.arxivId ? `arxiv:${ref.arxivId}` : doi ? `doi:${doi}` : `title:${title.toLowerCase()}`;
  return {
    ...ref,
    id,
    title,
    doi,
    authors: ref.authors.map(clean).filter(Boolean),
    venue: clean(ref.venue) || undefined,
    abstract: clean(ref.abstract) || undefined,
  };
}

export function detectFormat(text: string, filename = ""): ImportFormat {
  const name = filename.toLowerCase();
  const head = text.trimStart();
  if (name.endsWith(".json") || head.startsWith("[") || head.startsWith("{")) return "csl-json";
  if (name.endsWith(".ris") || /^TY {2}- /m.test(text)) return "ris";
  if (name.endsWith(".bib") || name.endsWith(".bibtex") || /@\w+\s*[{(]/.test(text)) return "bibtex";
  throw new ImportError("This file doesn't look like BibTeX, RIS or CSL JSON.");
}

export function parseReferences(text: string, filename = ""): ImportedReference[] {
  const format = detectFormat(text, filename);
  const refs = format === "bibtex" ? parseBibtex(text) : format === "ris" ? parseRis(text) : parseCslJson(text);
  // Drop duplicates inside the file too.
  const seen = new Set<string>();
  return refs.filter((ref) => !seen.has(ref.id) && Boolean(seen.add(ref.id)));
}

// ---------------------------------------------------------------- BibTeX

const LATEX_ACCENTS: Record<string, string> = { "'": "́", "`": "̀", "^": "̂", '"': "̈", "~": "̃", "=": "̄", ".": "̇", c: "̧", v: "̌", u: "̆", H: "̋" };

/** Turns the common LaTeX in titles and names into text: accents, escapes, braces, \emph{...}. */
export function latexToText(value: string): string {
  return value
    .replace(/\\([.'`^"~=]|[cvuH](?![a-zA-Z]))\s*\{?\\?([a-zA-Z])\}?/g, (_, accent: string, letter: string) =>
      (letter + (LATEX_ACCENTS[accent] ?? "")).normalize("NFC")
    )
    .replace(/\\(ss|ae|AE|oe|OE|o|O|l|L|aa|AA)\b\s?/g, (_, name: string) =>
      ({ ss: "ß", ae: "æ", AE: "Æ", oe: "œ", OE: "Œ", o: "ø", O: "Ø", l: "ł", L: "Ł", aa: "å", AA: "Å" })[name] ?? name
    )
    .replace(/\\(?:emph|textit|textbf|textsc|mathrm|text)\s*\{([^{}]*)\}/g, "$1")
    .replace(/\\([&%$#_{}])/g, "$1")
    // Other commands keep their name ({\TeX}book → TeXbook, \alpha → alpha). This runs before braces
    // go, so the command can't swallow the following word.
    .replace(/\\([a-zA-Z]+)\s?/g, "$1")
    .replace(/--/g, "–")
    .replace(/~/g, " ")
    .replace(/[{}]/g, "");
}

/** Reads a balanced {...} or "..." value starting at `start`; returns the raw text and where it ends. */
function readDelimited(text: string, start: number): [string, number] {
  const open = text[start];
  if (open === '"') {
    let depth = 0;
    for (let i = start + 1; i < text.length; i++) {
      const c = text[i];
      if (c === "{") depth++;
      else if (c === "}") depth--;
      else if (c === '"' && depth === 0 && text[i - 1] !== "\\") return [text.slice(start + 1, i), i + 1];
    }
    return [text.slice(start + 1), text.length];
  }
  let depth = 0;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (c === "{" && text[i - 1] !== "\\") depth++;
    else if (c === "}" && text[i - 1] !== "\\") {
      depth--;
      if (depth === 0) return [text.slice(start + 1, i), i + 1];
    }
  }
  return [text.slice(start + 1), text.length];
}

function parseBibtexFields(body: string, strings: Record<string, string>): Record<string, string> {
  const fields: Record<string, string> = {};
  let i = 0;
  while (i < body.length) {
    const nameMatch = /\s*,?\s*([A-Za-z][\w:-]*)\s*=\s*/y;
    nameMatch.lastIndex = i;
    const match = nameMatch.exec(body);
    if (!match) break;
    i = nameMatch.lastIndex;
    let value = "";
    // A value is one or more parts joined by #: {..}, "..", a number, or an @string name.
    for (;;) {
      while (body[i] === " " || body[i] === "\n" || body[i] === "\r" || body[i] === "\t") i++;
      const c = body[i];
      if (c === "{" || c === '"') {
        const [part, end] = readDelimited(body, i);
        value += part;
        i = end;
      } else {
        const bare = /[\w.:-]+/y;
        bare.lastIndex = i;
        const word = bare.exec(body)?.[0] ?? "";
        value += strings[word.toLowerCase()] ?? word;
        i += word.length || 1;
      }
      while (body[i] === " " || body[i] === "\n" || body[i] === "\r" || body[i] === "\t") i++;
      if (body[i] !== "#") break;
      i++;
    }
    fields[match[1]!.toLowerCase()] = value;
  }
  return fields;
}

const MONTHS = "jan feb mar apr may jun jul aug sep oct nov dec".split(" ");

export function parseBibtex(text: string): ImportedReference[] {
  const strings: Record<string, string> = Object.fromEntries(MONTHS.map((m) => [m, m]));
  const refs: ImportedReference[] = [];
  const entry = /@(\w+)\s*([{(])/g;
  let match: RegExpExecArray | null;
  while ((match = entry.exec(text))) {
    const type = match[1]!.toLowerCase();
    const openAt = match.index + match[0].length - 1;
    const [raw, end] = match[2] === "(" ? [text.slice(openAt + 1, text.indexOf(")", openAt)), text.indexOf(")", openAt) + 1] : readDelimited(text, openAt);
    entry.lastIndex = Math.max(end, entry.lastIndex);
    if (type === "comment" || type === "preamble") continue;
    if (type === "string") {
      Object.assign(strings, Object.fromEntries(Object.entries(parseBibtexFields(raw, strings)).map(([k, v]) => [k, v])));
      continue;
    }
    const comma = raw.indexOf(",");
    const fields = parseBibtexFields(comma >= 0 ? raw.slice(comma) : "", strings);
    const ref = finish({
      title: latexToText(fields.title ?? ""),
      authors: splitBibtexAuthors(fields.author ?? fields.editor ?? ""),
      year: yearFrom(fields.year ?? fields.date),
      venue: latexToText(fields.journal ?? fields.journaltitle ?? fields.booktitle ?? fields.publisher ?? ""),
      doi: cleanDoi(fields.doi),
      arxivId: arxivFrom(
        (fields.archiveprefix ?? fields.eprinttype ?? "").toLowerCase() === "arxiv" ? `arxiv ${fields.eprint}` : undefined,
        fields.url,
        fields.doi,
        fields.journal,
        fields.note
      ),
      url: fields.url,
      abstract: latexToText(fields.abstract ?? ""),
    });
    if (ref) refs.push(ref);
  }
  return refs;
}

/** "Vaswani, Ashish and Shazeer, Noam" → ["Ashish Vaswani", "Noam Shazeer"]. Brace-protected "and" is kept. */
function splitBibtexAuthors(value: string): string[] {
  const names: string[] = [];
  let depth = 0;
  let current = "";
  const words = value.split(/(\s+)/);
  for (const word of words) {
    for (const c of word) depth += c === "{" ? 1 : c === "}" ? -1 : 0;
    if (depth === 0 && word.toLowerCase() === "and") {
      names.push(current);
      current = "";
    } else current += word;
  }
  names.push(current);
  return names
    .map((name) => latexToText(name).trim())
    .filter((name) => name && name.toLowerCase() !== "others")
    .map((name) => {
      const [family, given] = name.split(/\s*,\s*/, 2);
      return given ? `${given} ${family}` : name;
    });
}

// ---------------------------------------------------------------- RIS

export function parseRis(text: string): ImportedReference[] {
  const refs: ImportedReference[] = [];
  let fields: Record<string, string[]> = {};
  let last = "";
  const flush = () => {
    const one = (...tags: string[]) => tags.map((t) => fields[t]?.[0]).find(Boolean);
    const ref = finish({
      title: one("TI", "T1", "CT", "BT") ?? "",
      authors: [...(fields.AU ?? []), ...(fields.A1 ?? [])].map((name) => {
        const [family, given] = name.split(/\s*,\s*/, 2);
        return given ? `${given} ${family}` : name;
      }),
      year: yearFrom(one("PY", "Y1", "DA")),
      venue: one("T2", "JO", "JF", "JA", "PB"),
      doi: cleanDoi(one("DO")),
      arxivId: arxivFrom(...(fields.UR ?? []), one("DO"), one("T2", "JO"), ...(fields.N1 ?? [])),
      url: one("UR"),
      abstract: one("AB", "N2"),
    });
    if (ref) refs.push(ref);
    fields = {};
  };
  for (const line of text.split(/\r?\n/)) {
    const match = line.match(/^([A-Z][A-Z0-9]) {2}-(?: (.*))?$/);
    if (match) {
      last = match[1]!;
      if (last === "ER") {
        flush();
        continue;
      }
      (fields[last] ??= []).push(clean(match[2]));
    } else if (last && line.trim() && fields[last]) {
      // Continuation lines (long abstracts).
      const list = fields[last]!;
      list[list.length - 1] = clean(`${list[list.length - 1]} ${line}`);
    }
  }
  if (Object.keys(fields).length) flush();
  return refs;
}

// ---------------------------------------------------------------- CSL JSON

type CslName = { family?: string; given?: string; literal?: string };
type CslItem = {
  title?: string;
  author?: CslName[];
  issued?: { "date-parts"?: Array<Array<number | string>>; raw?: string; literal?: string };
  "container-title"?: string;
  publisher?: string;
  DOI?: string;
  URL?: string;
  abstract?: string;
  number?: string;
  note?: string;
};

export function parseCslJson(text: string): ImportedReference[] {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new ImportError("This JSON file couldn't be read.");
  }
  const items = (Array.isArray(data) ? data : (data as { items?: unknown[] })?.items) as CslItem[] | undefined;
  if (!Array.isArray(items)) throw new ImportError("Expected a CSL JSON list of references.");
  return items.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const issued = item.issued?.["date-parts"]?.[0]?.[0] ?? item.issued?.raw ?? item.issued?.literal;
    const ref = finish({
      title: item.title ?? "",
      authors: (item.author ?? []).map((a) => a.literal ?? [a.given, a.family].filter(Boolean).join(" ")),
      year: yearFrom(issued),
      venue: item["container-title"] ?? item.publisher,
      doi: cleanDoi(item.DOI),
      arxivId: arxivFrom(item.URL, item.DOI, item.number, item["container-title"], item.note),
      url: item.URL,
      abstract: item.abstract,
    });
    return ref ? [ref] : [];
  });
}

/** What DecoDoc can analyze this reference from, best first. */
export function analysisInputFor(ref: ImportedReference):
  | { mode: "arxiv"; value: string }
  | { mode: "doi"; value: string }
  | { mode: "abstract"; value: string; title: string }
  | null {
  if (ref.arxivId) return { mode: "arxiv", value: ref.arxivId };
  if (ref.doi) return { mode: "doi", value: ref.doi };
  if (ref.abstract && ref.abstract.length >= 200) return { mode: "abstract", value: ref.abstract, title: ref.title };
  return null;
}
