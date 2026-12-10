import { afterEach, describe, expect, it } from "vitest";
import { errorFields, logEvent, setLogSink, withLogContext } from "./logger";

const lines: Array<{ line: string; level: string }> = [];

describe("structured logging", () => {
  afterEach(() => {
    lines.length = 0;
  });

  it("writes one JSON object per event with the correlation ids in scope", async () => {
    setLogSink((line, level) => lines.push({ line, level }));
    await withLogContext({ requestId: "req-1" }, async () => {
      await Promise.resolve();
      withLogContext({ jobId: "job-9" }, () => logEvent("job_done", { ms: 12, skipped: undefined }));
    });
    const entry = JSON.parse(lines[0]!.line);
    expect(entry).toMatchObject({ event: "job_done", level: "info", requestId: "req-1", jobId: "job-9", ms: 12 });
    expect("skipped" in entry).toBe(false);
  });

  it("describes errors without their message or stack", () => {
    const error = Object.assign(new Error("Paper 'Secret title' mismatched"), { code: "ANALYSIS_FAILED" });
    expect(errorFields(error)).toEqual({ errorCode: "ANALYSIS_FAILED", errorType: "Error" });
  });
});
