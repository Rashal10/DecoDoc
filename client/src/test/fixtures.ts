import type { AnalyzeResponse } from "@decodoc/shared";

const section = (lead: string) => ({ lead, bullets: [`${lead} detail`] });

/** A complete analysis payload for component tests. */
export function analysisFixture(overrides: { title?: string; abstract?: string; starterCode?: boolean } = {}): AnalyzeResponse {
  const paperId = "arxiv:1706.03762";
  return {
    paper: {
      id: paperId,
      title: overrides.title ?? "Attention Is All You Need",
      authors: ["Ashish Vaswani"],
      abstract:
        overrides.abstract ??
        "We propose the Transformer, a neural network architecture based on attention mechanisms for machine translation.",
      year: 2017,
      arxivId: "1706.03762",
    },
    analysis: {
      schemaVersion: 5,
      paperId,
      headline: "Attention replaces recurrence",
      tldr: "Transformers use attention only.",
      problem: section("Problem"),
      novelty: section("Novelty"),
      method: section("Method"),
      results: section("Results"),
      limitations: section("Limitations"),
      verdict: section("READ NOW: yes"),
      researchImpact: section("Impact"),
      industryRelevance: section("Industry"),
      difficulty: 60,
      hypeScore: 40,
      impactScore: 95,
      industryScore: 90,
      reproducibilityScore: 80,
      readingTimeMinutes: 45,
      student: { beginner: "Beginner text", intermediate: "Intermediate text", research: "Research text", prerequisites: ["Linear algebra"] },
      quiz: [{ question: "What replaces recurrence?", answer: "Self-attention." }],
      eli5: { eli5: "a", eli12: "b", eliUndergrad: "c", eliPhD: "d" },
      flashcards: [],
      gaps: { gaps: [], openQuestions: [], futureDirections: [] },
      citations: { nodes: [], edges: [] },
      genealogy: { ancestors: [], descendants: [] },
      hypeClaims: [],
      roadmap: [],
      interviewQA: [],
      starterCode: overrides.starterCode === false ? [] : [{ lang: "python", code: "print('hi')", explanation: "Hello" }],
    },
  } as unknown as AnalyzeResponse;
}
