import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ReviewCard } from "../lib/srs";

const card: ReviewCard = {
  id: "p1::abc",
  paperId: "p1",
  paperTitle: "Paper One",
  front: "What is attention?",
  back: "A weighted sum over values.",
  ease: 2.5,
  interval: 0,
  reps: 0,
  lapses: 0,
  due: "2020-01-01T00:00:00.000Z",
  addedAt: "2020-01-01T00:00:00.000Z",
};

const store = vi.hoisted(() => ({
  useReviewCards: vi.fn(),
  rateReviewCard: vi.fn(async () => undefined),
  removePaperFromReview: vi.fn(async () => undefined),
}));
const exporter = vi.hoisted(() => ({ downloadTextFile: vi.fn() }));
vi.mock("../lib/review-store", () => store);
vi.mock("../lib/export", () => exporter);
vi.mock("../lib/routes", () => ({ navigatePage: vi.fn(), navigatePaper: vi.fn() }));

const { ReviewPage } = await import("./ReviewPage");

describe("ReviewPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    store.useReviewCards.mockReturnValue({ cards: [card], ready: true });
  });

  it("reveals the answer with Space and grades with the number keys", async () => {
    render(<ReviewPage />);
    expect(screen.getByText("What is attention?")).toBeInTheDocument();
    expect(screen.queryByText("A weighted sum over values.")).not.toBeInTheDocument();

    fireEvent.keyDown(window, { key: " " });
    expect(screen.getByText("A weighted sum over values.")).toBeInTheDocument();

    await act(async () => {
      fireEvent.keyDown(window, { key: "3" });
    });
    expect(store.rateReviewCard).toHaveBeenCalledWith("p1::abc", "good");
  });

  it("ignores grading keys before the answer is shown", () => {
    render(<ReviewPage />);
    fireEvent.keyDown(window, { key: "4" });
    expect(store.rateReviewCard).not.toHaveBeenCalled();
  });

  it("does not grab keys while typing in a field", () => {
    render(
      <>
        <input aria-label="elsewhere" />
        <ReviewPage />
      </>
    );
    fireEvent.keyDown(screen.getByLabelText("elsewhere"), { key: " " });
    expect(screen.queryByText("A weighted sum over values.")).not.toBeInTheDocument();
  });

  it("exports the whole deck to Anki", () => {
    render(<ReviewPage />);
    fireEvent.click(screen.getByRole("button", { name: /export all to anki/i }));
    const [content, filename] = exporter.downloadTextFile.mock.calls[0] as [string, string];
    expect(filename).toBe("decodoc-flashcards.txt");
    expect(content).toContain("What is attention?");
  });
});
