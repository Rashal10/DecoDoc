import { expect, test } from "@playwright/test";
import { attention, mockApi } from "./mock-api";

test("analyze → results → save → review", async ({ page }) => {
  const calls = await mockApi(page);
  await page.goto("/");

  // Analyze
  await page.getByLabel("arXiv URL or ID").fill("1706.03762");
  await page.getByRole("button", { name: /^Analyze/ }).first().click();

  // The progress dialog walks through the server's stages.
  const progress = page.getByRole("dialog");
  await expect(progress).toBeVisible();
  await expect(progress.locator(".analysis-progress-step.is-done").first()).toBeVisible({ timeout: 10_000 });

  // Results
  await expect(page).toHaveURL(/\/paper\/arxiv%3A1706\.03762$/, { timeout: 20_000 });
  await expect(page.getByRole("heading", { level: 1, name: attention.paper.title })).toBeVisible();
  expect(calls.filter((c) => c === "GET /api/jobs/job-1").length).toBeGreaterThan(1);

  // Every claim links to its source passage.
  await page.getByRole("button", { name: /^Show source/ }).first().click();
  const source = page.getByRole("dialog", { name: /Attention Is All You Need/ });
  await expect(source.locator("mark[data-source-mark]")).toBeVisible();
  await expect(source.getByRole("link", { name: /Open the original PDF at page \d+/ })).toHaveAttribute(
    "href",
    /arxiv\.org\/pdf\/1706\.03762#page=\d+/
  );
  await page.keyboard.press("Escape");
  await expect(source).toBeHidden();

  // Save (signed out: kept in this browser)
  await page.getByRole("button", { name: "Bookmark paper" }).click();
  await expect(page.getByRole("button", { name: "Remove bookmark" })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Library", exact: true }).first().click();
  await expect(page.getByRole("button", { name: `Open paper: ${attention.paper.title}` }).first()).toBeVisible();

  // Add the flashcards to the review deck
  await page.getByRole("button", { name: `Open paper: ${attention.paper.title}` }).first().click();
  await page.getByRole("button", { name: /^Study/ }).click();
  await page.getByRole("tab", { name: "Flashcards" }).click();
  await page.getByRole("button", { name: /^Add \d+ cards?$/ }).click();
  await expect(page.getByText(/cards? in your review deck/)).toBeVisible();

  // Review: reveal a card and grade it
  await page.goto("/review");
  const card = page.getByRole("region", { name: "Flashcard review" });
  await expect(card).toBeVisible();
  await card.getByRole("button", { name: /show answer/i }).click();
  const before = await card.textContent();
  await card.getByRole("group", { name: "How well did you remember?" }).getByRole("button", { name: /Good/ }).click();
  await expect(card).not.toHaveText(before ?? "");
});

test("sample papers open instantly, with no account and no analysis call", async ({ page }) => {
  const calls = await mockApi(page);
  await page.goto("/");
  await page.getByRole("group", { name: /See a sample instantly/ }).getByRole("button", { name: "Attention" }).click();
  await expect(page).toHaveURL(/\/demo\/1706\.03762$/);
  await expect(page.getByRole("heading", { level: 1, name: attention.paper.title })).toBeVisible();
  await expect(page.getByRole("note")).toContainText("Sample analysis");
  // The sample's source text ships with it too.
  await page.getByRole("button", { name: /^Show source/ }).first().click();
  await expect(page.locator("mark[data-source-mark]")).toBeVisible();
  expect(calls.some((c) => c.startsWith("POST /api/analyze"))).toBe(false);
  expect(calls.some((c) => c.includes("/source"))).toBe(false);
});

test("a database outage shows a friendly banner instead of breaking", async ({ page }) => {
  await mockApi(page, { databaseDown: true });
  await page.goto("/library");
  const banner = page.getByRole("status").filter({ hasText: /database/i });
  await expect(banner).toBeVisible();
  await expect(banner.getByRole("button", { name: /try again|retry/i })).toBeVisible();
  // The page itself still renders.
  await expect(page.getByRole("heading", { level: 1, name: "Research Library" })).toBeVisible();
});
