import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ search: vi.fn() }));
const routes = vi.hoisted(() => ({ navigatePage: vi.fn(), navigatePaper: vi.fn() }));
vi.mock("../lib/api", async () => {
  const { ApiError } = await import("../lib/auth-api");
  return { api, ApiError };
});
vi.mock("../lib/routes", () => routes);

const { SearchPage } = await import("./SearchPage");
const { ApiError } = await import("../lib/auth-api");

describe("SearchPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.history.replaceState({}, "", "/search");
  });

  it("searches and opens a result", async () => {
    api.search.mockResolvedValue({
      results: [
        {
          paper: { id: "arxiv:1706.03762", title: "Attention Is All You Need", authors: ["Vaswani"], abstract: "" },
          score: 0.9,
          highlights: ["attention only"],
        },
      ],
    });
    render(<SearchPage />);
    fireEvent.change(screen.getByLabelText("Search analyzed papers"), { target: { value: "attention" } });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    const result = await screen.findByText("Attention Is All You Need");
    expect(window.location.search).toBe("?q=attention");
    fireEvent.click(result);
    expect(routes.navigatePaper).toHaveBeenCalledWith("arxiv:1706.03762");
  });

  it("explains rate limits in plain words", async () => {
    api.search.mockRejectedValue(new ApiError("Too many", { error: "RATE_LIMIT" }));
    render(<SearchPage />);
    fireEvent.click(screen.getByRole("button", { name: /attention without recurrence/i }));
    await waitFor(() => expect(screen.getByText(/wait a minute/i)).toBeInTheDocument());
  });
});
