import type { NextFunction, Request, Response } from "express";
import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  createAnonymousSession: vi.fn(async () => ({ id: "11111111-1111-4111-8111-111111111111" })),
  getAnonymousSession: vi.fn(async (id: string) => (id === "live" ? { id } : null)),
  getUserById: vi.fn(async () => null),
}));
vi.mock("./db", () => db);

const { attachAuthContext, ensureAnonymousSession, sessionCookieOptions, SESSION_COOKIE } = await import("./auth");

function fakeRequest(path: string, cookies: Record<string, string> = {}) {
  return { path, cookies } as unknown as Request;
}

function fakeResponse() {
  return { cookie: vi.fn() } as unknown as Response & { cookie: ReturnType<typeof vi.fn> };
}

async function run(
  middleware: (req: Request, res: Response, next: NextFunction) => Promise<void>,
  req: Request,
  res: Response
) {
  const next = vi.fn();
  await middleware(req, res, next);
  expect(next).toHaveBeenCalledWith();
}

describe("anonymous session lifecycle", () => {
  beforeEach(() => vi.clearAllMocks());

  it("never creates a session while reading cookies", async () => {
    const req = fakeRequest("/api/paper/x");
    const res = fakeResponse();
    await run(attachAuthContext, req, res);
    expect(db.createAnonymousSession).not.toHaveBeenCalled();
    expect(res.cookie).not.toHaveBeenCalled();
    expect(req.anonymousSession).toBeUndefined();
  });

  it("skips the database entirely for health checks", async () => {
    const req = fakeRequest("/api/health", { [SESSION_COOKIE]: "live" });
    await run(attachAuthContext, req, fakeResponse());
    expect(db.getAnonymousSession).not.toHaveBeenCalled();
  });

  it("reuses a live session cookie", async () => {
    const req = fakeRequest("/api/analyze", { [SESSION_COOKIE]: "live" });
    const res = fakeResponse();
    await run(attachAuthContext, req, res);
    await run(ensureAnonymousSession, req, res);
    expect(req.anonymousSession).toEqual({ id: "live" });
    expect(db.createAnonymousSession).not.toHaveBeenCalled();
  });

  it("mints a persistent session only where one is needed", async () => {
    const req = fakeRequest("/api/analyze", { [SESSION_COOKIE]: "expired" });
    const res = fakeResponse();
    await run(attachAuthContext, req, res);
    await run(ensureAnonymousSession, req, res);
    expect(db.createAnonymousSession).toHaveBeenCalledTimes(1);
    expect(res.cookie).toHaveBeenCalledWith(
      SESSION_COOKIE,
      "11111111-1111-4111-8111-111111111111",
      expect.objectContaining({ maxAge: 7 * 24 * 60 * 60 * 1000, path: "/", httpOnly: true })
    );
  });

  it("does not give signed-in users an anonymous session", async () => {
    const req = fakeRequest("/api/analyze");
    req.authUser = { id: "user-1", authProviderId: "email:a@example.com" };
    await run(ensureAnonymousSession, req, fakeResponse());
    expect(db.createAnonymousSession).not.toHaveBeenCalled();
  });

  it("matches the auth cookie lifetime", () => {
    expect(sessionCookieOptions()).toMatchObject({ maxAge: 7 * 24 * 60 * 60 * 1000, path: "/" });
  });
});
