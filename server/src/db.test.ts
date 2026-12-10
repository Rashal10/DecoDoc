import { describe, expect, it } from "vitest";
import { ANALYSIS_SCHEMA_VERSION } from "@decodoc/shared";
import { parseCachedAnalysis } from "./analysisCache";

describe("parseCachedAnalysis", () => {
  it("returns null for v1 legacy payloads", () => {
    const legacy = JSON.stringify({
      paperId: "arxiv:1706.03762",
      tldr: "Transformers use attention.",
      problem: "Old flat string format"
    });
    expect(parseCachedAnalysis(legacy)).toBeNull();
  });

  it("returns v2 analysis when schemaVersion matches", () => {
    const v2 = JSON.stringify({
      schemaVersion: ANALYSIS_SCHEMA_VERSION,
      paperId: "arxiv:1706.03762",
      headline: "Attention rewired NLP",
      tldr: "Transformers replace recurrence with attention."
    });
    const result = parseCachedAnalysis(v2);
    expect(result).not.toBeNull();
    expect(result?.schemaVersion).toBe(ANALYSIS_SCHEMA_VERSION);
    expect(result?.headline).toBe("Attention rewired NLP");
  });

  it("returns null for invalid JSON", () => {
    expect(parseCachedAnalysis("{not json")).toBeNull();
  });
});

describe("vector helpers", () => {
  it("parses pgvector text output", async () => {
    const { parseVectorText } = await import("./db");
    expect(parseVectorText("[1,0.5,-2e-05]")).toEqual([1, 0.5, -2e-5]);
    expect(parseVectorText(null)).toBeNull();
    expect(parseVectorText("[1,\"x\"]")).toBeNull();
    expect(parseVectorText("not a vector")).toBeNull();
  });

  it("recognises missing vector support even when the driver error is wrapped", async () => {
    const { isMissingVectorSupport, isUniqueViolation } = await import("./db");
    const wrapped = new Error("Failed query", { cause: { code: "42704", message: 'type "halfvec" does not exist' } });
    expect(isMissingVectorSupport(wrapped)).toBe(true);
    expect(isMissingVectorSupport({ code: "23505" })).toBe(false);
    expect(isUniqueViolation(new Error("x", { cause: { code: "23505" } }))).toBe(true);
  });
});
