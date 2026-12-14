import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { mockApi } from "./mock-api";

/** WCAG 2.1 A and AA rules on the main pages, in both themes. */
const PAGES = [
  { name: "home", path: "/", ready: "#paper-input" },
  { name: "sample paper", path: "/demo/1706.03762", ready: "h1" },
  { name: "library", path: "/library", ready: "h1" },
  { name: "review", path: "/review", ready: "h1" },
];

for (const scheme of ["light", "dark"] as const) {
  for (const target of PAGES) {
    test(`${target.name} has no WCAG A/AA violations (${scheme})`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
      await mockApi(page);
      await page.goto(target.path);
      await page.locator(target.ready).first().waitFor();
      // Let lazy sections and fonts settle.
      await page.waitForLoadState("networkidle");

      const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
      const summary = results.violations.map((v) => ({
        rule: v.id,
        impact: v.impact,
        help: v.help,
        nodes: v.nodes.slice(0, 4).map((n) => `${n.target.join(" ")} :: ${n.failureSummary?.split("\n").slice(1, 2).join(" ")}`),
      }));
      expect(summary, JSON.stringify(summary, null, 2)).toEqual([]);
    });
  }
}
