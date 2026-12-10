import type {
  Analysis,
  AnalysisFlashcard,
  AnalysisSection,
  GenealogyEntry,
  Paper,
  StarterCodeBlock
} from "@decodoc/shared";

export function buildSourceCorpus(paper: Paper): string {
  return `${paper.title}\n${paper.abstract}`.toLowerCase();
}

function corpusContainsNumber(corpus: string, value: string): boolean {
  if (corpus.includes(value)) return true;
  const stripped = value.replace(/\.0+$/, "");
  return stripped !== value && corpus.includes(stripped);
}

function sentenceHasUngroundedClaims(sentence: string, corpus: string): boolean {
  const percentages = sentence.match(/\b\d+(?:\.\d+)?\s*%/g) ?? [];
  for (const pct of percentages) {
    const num = pct.match(/\d+(?:\.\d+)?/)?.[0];
    if (num && !corpusContainsNumber(corpus, num)) return true;
  }

  const metricNumbers = [
    ...(sentence.match(/\b(?:iou|bleu|f1|map|ap|accuracy|recall|precision)\s*(?:of|@|:|=)?\s*(\d+(?:\.\d+)?)/gi) ?? [])
  ];
  for (const match of metricNumbers) {
    const num = match.match(/(\d+(?:\.\d+)?)/)?.[1];
    if (num && !corpusContainsNumber(corpus, num)) return true;
  }

  const standaloneMetrics = sentence.match(/\b\d+(?:\.\d+)?\s*(?:iou|bleu|f1|map)\b/gi) ?? [];
  for (const match of standaloneMetrics) {
    const num = match.match(/\d+(?:\.\d+)?/)?.[0];
    if (num && !corpusContainsNumber(corpus, num)) return true;
  }

  // A name the paper never mentions is only a problem when the sentence uses it to claim a result
  // ("outperformed baselines on FOOBAR", "trained on the FOOBAR dataset"). Mentioning a standard
  // term like MNIST or RLHF in passing is fine.
  if (CLAIM_CONTEXT.test(sentence) && ungroundedNames(sentence, corpus).length > 0) return true;

  return false;
}

// Uppercase acronyms, optionally with digits or hyphenated parts: MNIST, GPT-4, SA-1B, CIFAR-10.
const UPPERCASE_NAME = /\b[A-Z][A-Z0-9]*(?:-[A-Z0-9]+)*\b/g;

// Words that turn a mention into an evaluative or empirical claim.
const CLAIM_CONTEXT =
  /\d|\b(?:outperform\w*|surpass\w*|beat(?:s|ing)?|state[- ]of[- ]the[- ]art|sota|achiev\w*|scor\w*|benchmark\w*|dataset\w*|evaluat\w*|tested on|trained on|fine-?tuned on|improv\w*|accuracy|baseline\w*)\b/i;

/** Widely used acronyms, benchmarks and models, plus all-caps words the analysis prompt itself uses. */
const KNOWN_TERMS = new Set([
  // ML datasets, benchmarks and metrics
  "MNIST", "CIFAR", "IMAGENET", "COCO", "GLUE", "SUPERGLUE", "SQUAD", "MMLU", "HELLASWAG", "WMT", "ROUGE",
  "BLEU", "METEOR", "CIDER", "FID", "AUC", "ROC", "MSE", "RMSE", "MAE", "IOU", "PSNR", "SSIM", "WER",
  "PASCAL", "VOC", "KITTI", "LAION", "MSMARCO", "HUMANEVAL", "GSM8K", "ARC", "NLI", "SNLI", "MNLI",
  // Models and methods
  "BERT", "GPT", "LLAMA", "RLHF", "DPO", "PPO", "CLIP", "VIT", "RESNET", "VGG", "LSTM", "GRU", "CNN", "RNN",
  "GAN", "GANS", "VAE", "MLP", "LORA", "SGD", "ADAM", "ADAMW", "BPE", "DQN", "MCTS", "YOLO", "UNET", "NERF",
  "SAM", "DINO", "MOE", "RAG", "LLM", "LLMS", "VLM", "NLP", "SVM", "PCA", "KNN", "BERTSCORE",
  // Computing
  "API", "APIS", "GPU", "GPUS", "TPU", "TPUS", "CPU", "CUDA", "FLOPS", "FLOP", "JSON", "HTTP", "SQL",
  // Science and maths
  "CRISPR", "DNA", "RNA", "MRNA", "PCR", "MRI", "FMRI", "EEG", "ECG", "PDE", "PDES", "ODE", "ODES", "FFT",
  "HIV", "COVID", "SARS", "WHO", "NASA", "LIGO", "QED", "QCD", "ATP", "PPI",
  // Prompt vocabulary and emphasis
  "READ", "NOW", "SKIM", "SKIP", "LATER", "HIGH", "MODERATE", "LOW", "TLDR", "NOTE", "NOT", "AND", "THE",
  "ONLY", "MUST", "VERY", "ALL", "NEW", "BEST", "SOTA", "ELI5",
]);

function isKnownTerm(token: string): boolean {
  if (KNOWN_TERMS.has(token)) return true;
  // GPT-4, CIFAR-10, LLAMA-2: judge by the family name.
  const family = token.split("-")[0] ?? token;
  return KNOWN_TERMS.has(family.replace(/\d+$/, ""));
}

/** Uppercase names (4+ letters) in the sentence that neither the paper nor the allowlist contain. */
export function ungroundedNames(sentence: string, corpus: string): string[] {
  const tokens = sentence.match(UPPERCASE_NAME) ?? [];
  return tokens.filter((token) => {
    const letters = token.replace(/[^A-Z]/g, "");
    if (letters.length < 4) return false;
    if (isKnownTerm(token)) return false;
    return !corpus.includes(token.toLowerCase());
  });
}

function stripUngrounded(sentence: string, corpus: string): string {
  let out = sentence.replace(/\b\d+(?:\.\d+)?\s*%/g, "");
  for (const name of ungroundedNames(out, corpus)) out = out.split(name).join("");
  return out.replace(/\s{2,}/g, " ").trim();
}

export function sanitizeGroundedText(text: string, corpus: string): string {
  if (!text?.trim()) return text ?? "";

  const sentences = text.split(/(?<=[.!?])\s+/).filter(Boolean);
  if (sentences.length === 0) return text.trim();

  const kept = sentences.filter((sentence) => !sentenceHasUngroundedClaims(sentence, corpus));
  if (kept.length === 0) {
    const first = sentences[0] ?? "";
    return sentenceHasUngroundedClaims(first, corpus)
      ? stripUngrounded(first, corpus)
      : first;
  }
  return kept.join(" ").trim();
}

export function sanitizeSection(section: AnalysisSection, corpus: string): AnalysisSection {
  const bullets = section.bullets
    .map((bullet) => sanitizeGroundedText(bullet, corpus))
    .filter((bullet) => bullet.length > 0);

  const lead = sanitizeGroundedText(section.lead, corpus);
  const detail = section.detail ? sanitizeGroundedText(section.detail, corpus) : undefined;

  return {
    lead: lead || section.lead,
    bullets: bullets.length > 0 ? bullets : section.bullets.map((b) => sanitizeGroundedText(b, corpus)).slice(0, 1),
    detail: detail || undefined
  };
}

export function sanitizeFlashcards(cards: AnalysisFlashcard[], corpus: string): AnalysisFlashcard[] {
  return cards.filter((card) => {
    const back = card.back ?? "";
    if (!back.trim()) return false;
    if (card.category === "Results" && sentenceHasUngroundedClaims(back, corpus)) return false;
    return !sentenceHasUngroundedClaims(back, corpus);
  }).map((card) => ({
    ...card,
    back: sanitizeGroundedText(card.back, corpus),
    front: sanitizeGroundedText(card.front, corpus)
  }));
}

export function sanitizeQaPairs<T extends { question: string; answer: string }>(pairs: T[], corpus: string): T[] {
  return pairs
    .map((pair) => ({
      ...pair,
      question: sanitizeGroundedText(pair.question, corpus),
      answer: sanitizeGroundedText(pair.answer, corpus)
    }))
    .filter((pair) => pair.question.length > 0 && pair.answer.length > 0);
}

const STARTER_CODE_TYPO_FIXES: Array<[RegExp, string]> = [
  [/sam_model_ized_registry/g, "sam_model_registry"],
  [/torch\.from_numpy\(/g, "torch.from_numpy("]
];

const STRING_LITERALS = /"""[\s\S]*?"""|'''[\s\S]*?'''|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`/g;

/** Rough truncation check: unclosed brackets or a dangling last line mean the model was cut off. */
export function looksTruncated(code: string, lang = ""): boolean {
  const trimmed = code.trimEnd();
  const lastLine = trimmed.split("\n").pop() ?? "";
  // A lone "..." line is Python's Ellipsis placeholder; "..." after code means the output stopped.
  if (/(?:\.\.\.|…)$/.test(lastLine) && !/^\s*\.\.\.\s*$/.test(lastLine)) return true;
  if (/[,([{=+\\]$/.test(trimmed)) return true;
  if ((trimmed.match(/"""/g)?.length ?? 0) % 2 === 1) return true;
  if ((trimmed.match(/'''/g)?.length ?? 0) % 2 === 1) return true;

  let body = trimmed.replace(STRING_LITERALS, "");
  body = body.replace(/#.*$/gm, "");
  if (!/^py/i.test(lang)) body = body.replace(/\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");
  const pairs: Array<[string, string]> = [["(", ")"], ["[", "]"], ["{", "}"]];
  return pairs.some(([open, close]) => body.split(open).length > body.split(close).length);
}

export function sanitizeStarterCode(blocks: StarterCodeBlock[]): StarterCodeBlock[] {
  return blocks
    .map((block) => {
      let code = block.code ?? "";
      for (const [pattern, replacement] of STARTER_CODE_TYPO_FIXES) {
        code = code.replace(pattern, replacement);
      }
      return { ...block, code };
    })
    .filter((block) => {
      const code = block.code ?? "";
      if (!code.trim()) return false;
      // Hallucinated API names the typo fixes could not repair.
      if (/ized_registry|_ized_/.test(code)) return false;
      return !looksTruncated(code, block.lang);
    });
}

function isVagueGenealogyEntry(entry: GenealogyEntry): boolean {
  const authors = entry.authors?.trim() ?? "";
  return (
    !entry.title?.trim() ||
    /^various$/i.test(authors) ||
    /^unknown$/i.test(authors) ||
    /^n\/?a$/i.test(authors)
  );
}

export function sanitizeGenealogy(
  genealogy: Analysis["genealogy"],
  paperYear?: number
): Analysis["genealogy"] {
  const referenceYear = paperYear ?? new Date().getFullYear();

  const ancestors = (genealogy?.ancestors ?? [])
    .filter((entry) => !isVagueGenealogyEntry(entry))
    .filter((entry) => !entry.year || entry.year < referenceYear);

  // Descendants are almost always hallucinated — especially for recent papers.
  // Only keep chronologically valid entries for papers at least 2 years old.
  const currentYear = new Date().getFullYear();
  const descendants =
    referenceYear <= currentYear - 2
      ? (genealogy?.descendants ?? [])
          .filter((entry) => !isVagueGenealogyEntry(entry))
          .filter((entry) => entry.year > referenceYear)
      : [];

  return { ancestors, descendants };
}

export function validateAnalysis(analysis: Analysis, paper: Paper): Analysis {
  const corpus = buildSourceCorpus(paper);

  return {
    ...analysis,
    problem: sanitizeSection(analysis.problem, corpus),
    novelty: sanitizeSection(analysis.novelty, corpus),
    method: sanitizeSection(analysis.method, corpus),
    results: sanitizeSection(analysis.results, corpus),
    limitations: sanitizeSection(analysis.limitations, corpus),
    verdict: sanitizeSection(analysis.verdict, corpus),
    researchImpact: sanitizeSection(analysis.researchImpact, corpus),
    industryRelevance: sanitizeSection(analysis.industryRelevance, corpus),
    tldr: sanitizeGroundedText(analysis.tldr, corpus) || analysis.tldr,
    headline: sanitizeGroundedText(analysis.headline, corpus) || analysis.headline,
    student: {
      ...analysis.student,
      beginner: sanitizeGroundedText(analysis.student.beginner, corpus),
      intermediate: sanitizeGroundedText(analysis.student.intermediate, corpus),
      research: sanitizeGroundedText(analysis.student.research, corpus)
    },
    eli5: {
      eli5: sanitizeGroundedText(analysis.eli5.eli5, corpus),
      eli12: sanitizeGroundedText(analysis.eli5.eli12, corpus),
      eliUndergrad: sanitizeGroundedText(analysis.eli5.eliUndergrad, corpus),
      eliPhD: sanitizeGroundedText(analysis.eli5.eliPhD, corpus)
    },
    flashcards: sanitizeFlashcards(analysis.flashcards, corpus),
    quiz: sanitizeQaPairs(analysis.quiz, corpus),
    interviewQA: sanitizeQaPairs(analysis.interviewQA, corpus),
    hypeClaims: analysis.hypeClaims.map((claim) => ({
      ...claim,
      claim: sanitizeGroundedText(claim.claim, corpus),
      realityCheck: sanitizeGroundedText(claim.realityCheck, corpus)
    })),
    gaps: {
      ...analysis.gaps,
      gaps: analysis.gaps.gaps.map((gap) => ({
        ...gap,
        description: sanitizeGroundedText(gap.description, corpus),
        evidence: sanitizeGroundedText(gap.evidence, corpus)
      }))
    },
    genealogy: sanitizeGenealogy(analysis.genealogy, paper.year),
    starterCode: sanitizeStarterCode(analysis.starterCode)
  };
}
