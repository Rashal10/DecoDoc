import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ReviewCard } from "./srs";

const memory = new Map<string, unknown>();
vi.mock("idb-keyval", () => ({
  get: vi.fn(async (key: string) => memory.get(key)),
  set: vi.fn(async (key: string, value: unknown) => {
    memory.set(key, value);
  }),
}));

const api = vi.hoisted(() => ({
  reviewCards: vi.fn(),
  syncReviewCards: vi.fn(),
  putReviewCard: vi.fn(async () => ({})),
  deleteReviewPaper: vi.fn(async () => ({ removed: 1 })),
}));
vi.mock("./api", () => ({ api }));

const store = await import("./review-store");

function card(id: string, overrides: Partial<ReviewCard> = {}): ReviewCard {
  return {
    id: `p1::${id}`,
    paperId: "p1",
    paperTitle: "Paper",
    front: `front ${id}`,
    back: `back ${id}`,
    ease: 2.5,
    interval: 0,
    reps: 0,
    lapses: 0,
    due: "2026-01-01T00:00:00.000Z",
    addedAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

describe("review deck account sync", () => {
  beforeEach(() => {
    memory.clear();
    vi.clearAllMocks();
    store.__resetReviewStoreForTests();
  });

  it("keeps the newer copy of each card when merging decks", () => {
    const localNewer = card("a", { reps: 2, lastReviewedAt: "2026-03-01T00:00:00Z" });
    const remoteOlder = card("a", { reps: 5, lastReviewedAt: "2026-01-01T00:00:00Z" });
    const remoteOnly = card("b");
    const merged = store.mergeDecks([localNewer], [remoteOlder, remoteOnly]);
    expect(merged).toHaveLength(2);
    expect(merged.find((c) => c.id === "p1::a")?.reps).toBe(2);
  });

  it("uploads the local deck on sign-in and stores the account's merged deck", async () => {
    memory.set("decodoc:review-cards", [card("a")]);
    const reviewedElsewhere = card("a", { reps: 3, lastReviewedAt: "2026-02-01T00:00:00Z" });
    api.syncReviewCards.mockResolvedValue({ cards: [reviewedElsewhere, card("c")] });

    await store.syncReviewCardsWithAccount();

    expect(api.syncReviewCards).toHaveBeenCalledWith([expect.objectContaining({ id: "p1::a" })]);
    const saved = memory.get("decodoc:review-cards") as ReviewCard[];
    expect(saved.map((c) => c.id).sort()).toEqual(["p1::a", "p1::c"]);
    expect(saved.find((c) => c.id === "p1::a")?.reps).toBe(3);
  });

  it("pushes ratings and removals only after sign-in", async () => {
    memory.set("decodoc:review-cards", [card("a")]);
    await store.rateReviewCard("p1::a", "good");
    expect(api.putReviewCard).not.toHaveBeenCalled();

    api.syncReviewCards.mockResolvedValue({ cards: [] });
    await store.syncReviewCardsWithAccount();
    await store.rateReviewCard("p1::a", "good");
    expect(api.putReviewCard).toHaveBeenCalledWith(expect.objectContaining({ id: "p1::a", reps: 2 }));

    await store.removePaperFromReview("p1");
    expect(api.deleteReviewPaper).toHaveBeenCalledWith("p1");

    store.setReviewAccountSync(false);
    await store.removePaperFromReview("p1");
    expect(api.deleteReviewPaper).toHaveBeenCalledTimes(1);
  });
});
