import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { analysisFixture } from "../test/fixtures";

const api = vi.hoisted(() => ({
  ANALYSIS_CANCELLED: "Analysis cancelled.",
  ANALYZE_TIMEOUT_MS: 1000,
  PDF_UPLOAD_TIMEOUT_MS: 1000,
  api: { paper: vi.fn(), analyze: vi.fn(), uploadPdf: vi.fn() },
  beginAnalysisSession: vi.fn(() => new AbortController().signal),
  cancelActiveAnalysis: vi.fn(),
  endAnalysisSession: vi.fn(),
  savePendingAnalysis: vi.fn(),
  loadPendingAnalysis: vi.fn(),
  clearPendingAnalysis: vi.fn(),
}));
const routes = vi.hoisted(() => ({ navigatePage: vi.fn(), navigatePaper: vi.fn(), replacePaperPath: vi.fn() }));
vi.mock("../lib/api", async () => ({ ...api, ApiError: (await import("../lib/auth-api")).ApiError }));
vi.mock("../lib/routes", () => routes);
vi.mock("../lib/pdf", () => ({ extractPdfText: vi.fn() }));

const { useAnalysis } = await import("./use-analysis");
const { ApiError } = await import("../lib/auth-api");

function setup(isSignedIn = false) {
  const callbacks = {
    onResult: vi.fn(async () => undefined),
    onUsageChange: vi.fn(async () => undefined),
    onLoginRequired: vi.fn(),
  };
  const hook = renderHook((props: { isSignedIn: boolean }) => useAnalysis({ ...callbacks, ...props }), {
    initialProps: { isSignedIn },
  });
  return { ...hook, callbacks };
}

describe("useAnalysis", () => {
  beforeEach(() => vi.clearAllMocks());

  it("opens a stored paper without the analysis overlay", async () => {
    const fixture = analysisFixture();
    let resolve: (value: unknown) => void = () => undefined;
    api.api.paper.mockReturnValue(new Promise((r) => (resolve = r)));
    const { result, callbacks } = setup();

    act(() => void result.current.openPaper(fixture.paper.id));
    expect(result.current.loadingPaperId).toBe(fixture.paper.id);
    expect(result.current.busy).toBe(false);

    await act(async () => resolve(fixture));
    expect(result.current.loadingPaperId).toBeNull();
    expect(result.current.result?.paper.id).toBe(fixture.paper.id);
    expect(callbacks.onResult).toHaveBeenCalled();
  });

  it("moves an alias URL to the canonical paper id", async () => {
    api.api.paper.mockResolvedValue(analysisFixture());
    const { result } = setup();
    await act(() => result.current.openPaper("1706.03762"));
    expect(routes.replacePaperPath).toHaveBeenCalledWith("arxiv:1706.03762");
  });

  it("falls back home with an error when a paper cannot be opened", async () => {
    api.api.paper.mockRejectedValue(new Error("Paper not found."));
    const { result } = setup();
    await act(() => result.current.openPaper("missing"));
    expect(result.current.error).toBeTruthy();
    expect(result.current.result).toBeNull();
    expect(routes.navigatePage).toHaveBeenCalledWith("home");
  });

  it("stop() cancels and ignores the late response", async () => {
    let resolve: (value: unknown) => void = () => undefined;
    api.api.analyze.mockReturnValue(new Promise((r) => (resolve = r)));
    const { result } = setup();

    act(() => void result.current.analyze());
    await waitFor(() => expect(result.current.busy).toBe(true));
    act(() => result.current.stop());
    expect(result.current.busy).toBe(false);
    expect(api.cancelActiveAnalysis).toHaveBeenCalled();

    await act(async () => resolve(analysisFixture()));
    expect(result.current.result).toBeNull();
    expect(routes.navigatePaper).not.toHaveBeenCalled();
  });

  it("retries the blocked analysis after the user signs in", async () => {
    api.api.analyze.mockRejectedValueOnce(new ApiError("Sign in to continue.", { error: "LOGIN_REQUIRED" }));
    const { result, rerender, callbacks } = setup(false);

    await act(() => result.current.analyze());
    expect(callbacks.onLoginRequired).toHaveBeenCalled();
    expect(api.savePendingAnalysis).toHaveBeenCalledWith(expect.objectContaining({ mode: "arxiv", value: "1706.03762" }));

    api.loadPendingAnalysis.mockReturnValue({ mode: "arxiv", value: "1706.03762" });
    api.api.analyze.mockResolvedValueOnce(analysisFixture());
    rerender({ isSignedIn: true });

    await waitFor(() => expect(result.current.result?.paper.id).toBe("arxiv:1706.03762"));
    expect(api.api.analyze).toHaveBeenCalledTimes(2);
    expect(api.clearPendingAnalysis).toHaveBeenCalled();
  });
});
