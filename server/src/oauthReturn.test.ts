import { describe, expect, it } from "vitest";
import { decodeOAuthState, encodeOAuthState, safeReturnTo } from "./auth-routes";

describe("Google sign-in returnTo", () => {
  it("keeps same-site relative paths", () => {
    expect(safeReturnTo("/library")).toBe("/library");
    expect(safeReturnTo("/paper/arxiv%3A1706.03762")).toBe("/paper/arxiv%3A1706.03762");
    expect(safeReturnTo("/search?q=attention")).toBe("/search?q=attention");
  });

  it("rejects anything that could leave the site", () => {
    for (const value of [
      "//evil.example",
      "/\\evil.example",
      "https://evil.example/",
      "javascript:alert(1)",
      "library",
      "/a\nb",
      "",
      undefined,
      ["/library"],
    ]) {
      expect(safeReturnTo(value)).toBeNull();
    }
  });

  it("round-trips the state with and without a return path", () => {
    expect(decodeOAuthState(encodeOAuthState("abc123", "/library?x=1"))).toEqual({
      state: "abc123",
      returnTo: "/library?x=1",
    });
    expect(decodeOAuthState(encodeOAuthState("abc123", null))).toEqual({ state: "abc123", returnTo: null });
    expect(decodeOAuthState(undefined)).toBeNull();
  });

  it("drops a tampered return path but keeps the state check", () => {
    expect(decodeOAuthState(`abc123:${encodeURIComponent("//evil.example")}`)).toEqual({
      state: "abc123",
      returnTo: null,
    });
  });
});
