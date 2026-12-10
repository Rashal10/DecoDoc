import type { Request } from "express";
import rateLimit, { ipKeyGenerator } from "express-rate-limit";

// Counters live in process memory (express-rate-limit's default MemoryStore). That is correct for the
// single API instance we deploy. Running several replicas would need a shared store (Postgres/Redis),
// otherwise each replica enforces its own budget. /api/health is never behind a limiter.

const HOUR_MS = 60 * 60 * 1000;

const READ_ONLY_AUTH_PATHS = new Set(["/me", "/config"]);

/** Session checks run on every page load; only credential-handling auth routes count toward the limit. */
export function isReadOnlyAuthRequest(req: Pick<Request, "method" | "path">): boolean {
  return req.method === "GET" && READ_ONLY_AUTH_PATHS.has(req.path);
}

export function analysisRateKey(req: Request): string {
  if (req.authUser?.id) return `user:${req.authUser.id}`;
  if (req.anonymousSession?.id) return `session:${req.anonymousSession.id}`;
  return ipKeyGenerator(req.ip ?? "0.0.0.0");
}

export const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  skip: isReadOnlyAuthRequest,
  message: { error: "RATE_LIMIT", message: "Too many auth attempts. Try again later." },
});

export const searchLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "RATE_LIMIT", message: "Too many search requests. Try again in a minute." },
});

export const analyzeAccountLimiter = rateLimit({
  windowMs: HOUR_MS,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => analysisRateKey(req),
  message: { error: "RATE_LIMIT", message: "Too many analyses from this account. Try again in an hour." },
});

export const analyzeNetworkLimiter = rateLimit({
  windowMs: HOUR_MS,
  max: 80,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "RATE_LIMIT", message: "Too many analyses from this network. Try again in an hour." },
});

/** Follow-up AI calls on stored papers (Ask, Compare). Separate from the analysis quota. */
export const paperToolsLimiter = rateLimit({
  windowMs: HOUR_MS,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => analysisRateKey(req),
  message: { error: "RATE_LIMIT", message: "Too many questions for now. Try again in an hour." },
});
