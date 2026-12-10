import cookieParser from "cookie-parser";
import type { NextFunction, Request, Response } from "express";
import { createAnonymousSession, getAnonymousSession, getUserById } from "./db";
import { AUTH_COOKIE, verifyAuthToken } from "./jwt-auth";

export const SESSION_COOKIE = "decodoc_sid";

declare global {
  // Express.Request augmentation requires a namespace (not a separate module).
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      authUser?: { id: string; authProviderId: string };
      anonymousSession?: { id: string };
    }
  }
}

export const parseCookies = cookieParser();

export const SESSION_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

export function sessionCookieOptions() {
  const isProduction = process.env.NODE_ENV === "production";
  return {
    httpOnly: true,
    secure: isProduction,
    sameSite: (isProduction ? "none" : "lax") as "none" | "lax",
    // Persist the cookie for as long as the anonymous_sessions row lives.
    maxAge: SESSION_MAX_AGE_MS,
    path: "/",
  };
}

// Paths that never need an identity. Skipping them keeps health probes off the database.
const IDENTITY_FREE_PATHS = new Set(["/", "/api/health"]);

async function resolveJwtUser(req: Request): Promise<{ id: string; authProviderId: string } | null> {
  const token = req.cookies?.[AUTH_COOKIE] as string | undefined;
  if (!token) return null;
  const payload = await verifyAuthToken(token);
  if (!payload) return null;
  const user = await getUserById(payload.sub);
  if (!user) return null;
  return { id: user.id, authProviderId: user.authProviderId };
}

/**
 * Reads the auth and session cookies. Never writes to the database, so bots and
 * health monitors without cookies do not create anonymous_sessions rows.
 */
export async function attachAuthContext(req: Request, _res: Response, next: NextFunction) {
  try {
    if (IDENTITY_FREE_PATHS.has(req.path)) return next();

    const jwtUser = await resolveJwtUser(req);
    if (jwtUser) {
      req.authUser = jwtUser;
    }

    const sessionId = req.cookies?.[SESSION_COOKIE] as string | undefined;
    if (sessionId) {
      const session = await getAnonymousSession(sessionId);
      if (session) {
        req.anonymousSession = { id: session.id };
      }
    }

    next();
  } catch (error) {
    next(error);
  }
}

/**
 * Creates an anonymous session (row + cookie) for a visitor who has neither an
 * account nor a live session. Mount it only on endpoints that issue or consume
 * anonymous session state.
 */
export async function ensureAnonymousSession(req: Request, res: Response, next: NextFunction) {
  try {
    if (!req.authUser && !req.anonymousSession) {
      const session = await createAnonymousSession();
      res.cookie(SESSION_COOKIE, session.id, sessionCookieOptions());
      req.anonymousSession = { id: session.id };
    }
    next();
  } catch (error) {
    next(error);
  }
}

export function requireAuth(req: Request, res: Response, next: NextFunction) {
  if (!req.authUser) {
    return res.status(401).json({ error: "AUTH_REQUIRED", message: "Sign in required." });
  }
  next();
}
