import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { Page, Route } from "@playwright/test";

/** A real DecoDoc result (the bundled Attention sample), so the UI renders exactly what users see. */
export const attention = JSON.parse(
  readFileSync(fileURLToPath(new URL("../public/demo/1706.03762.json", import.meta.url)), "utf8")
) as { paper: { id: string; title: string }; analysis: Record<string, unknown>; source: unknown };

type Options = {
  /** Stages the job reports before it finishes, one per poll. */
  stages?: string[];
  /** Makes every API call except /api/health answer 503 DATABASE_UNAVAILABLE. */
  databaseDown?: boolean;
};

const json = (route: Route, status: number, body: unknown) =>
  route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });

/**
 * Answers the client's API calls for a signed-out visitor. Returns the calls seen, to assert on.
 * Anything unexpected fails loudly with a 500, so a new endpoint can't silently pass.
 */
export async function mockApi(page: Page, options: Options = {}) {
  const stages = [...(options.stages ?? ["reading", "analyzing", "grounding", "citations", "saving"])];
  const calls: string[] = [];
  let analyzed = false;

  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    calls.push(`${request.method()} ${path}`);

    if (path === "/api/health") return json(route, 200, { ok: true, service: "DecoDoc API", database: !options.databaseDown });
    if (options.databaseDown) {
      return json(route, 503, {
        error: "DATABASE_UNAVAILABLE",
        message: "DecoDoc can't reach its database right now. Nothing you saved is lost. Try again in a minute.",
      });
    }
    if (path === "/api/auth/config") return json(route, 200, { google: false });
    if (path === "/api/auth/me") return json(route, 401, { error: "UNAUTHORIZED", message: "Not signed in." });
    if (path === "/api/me/usage") {
      return json(route, 200, { authenticated: false, used: analyzed ? 1 : 0, limit: 3, remaining: analyzed ? 2 : 3 });
    }
    if (path === "/api/analyze" && request.method() === "POST") {
      const body = request.postDataJSON() as { inputType: string; value: string };
      if (body.inputType !== "arxiv" || !body.value.includes("1706.03762")) {
        return json(route, 404, { error: "NOT_FOUND", message: "Paper not found." });
      }
      return json(route, 202, { jobId: "job-1", status: "queued" });
    }
    if (path === "/api/jobs/job-1") {
      const stage = stages.shift();
      if (stage) return json(route, 200, { status: "running", stage });
      analyzed = true;
      return json(route, 200, { status: "done", paper: attention.paper, analysis: attention.analysis });
    }
    if (path === `/api/paper/${encodeURIComponent(attention.paper.id)}/source`) return json(route, 200, attention.source);
    if (path === `/api/paper/${encodeURIComponent(attention.paper.id)}`) {
      return json(route, 200, { paper: attention.paper, analysis: attention.analysis });
    }
    if (path.startsWith("/api/search")) return json(route, 200, { results: [] });
    if (path.startsWith("/api/library/") || path.startsWith("/api/review/")) {
      return json(route, 401, { error: "AUTH_REQUIRED", message: "Sign in to sync." });
    }
    return json(route, 500, { error: "UNMOCKED", message: `No mock for ${request.method()} ${path}` });
  });

  return calls;
}
