import { randomUUID } from "node:crypto";
import express from "express";
import cors from "cors";
import helmet from "helmet";
import multer from "multer";
import { ZodError } from "zod";
import { isAllowedOrigin } from "./config";
import { attachAuthContext, parseCookies } from "./auth";
import { authRouter } from "./auth-routes";
import { isDatabaseConnectionError, isDatabaseReady } from "./init-db";
import { HttpError } from "./httpError";
import { errorFields, logEvent, withLogContext } from "./logger";
import { requireTrustedOrigin } from "./origin";
import { authLimiter } from "./rateLimit";
import { router as apiRouter } from "./routes";

export const DATABASE_UNAVAILABLE = {
  error: "DATABASE_UNAVAILABLE",
  message: "DecoDoc can't reach its database right now. Nothing you saved is lost. Try again in a minute.",
} as const;

export function createApp() {
  const app = express();

  // Production traffic passes through Cloudflare and then the Render proxy.
  // Trusting two hops makes req.ip the visitor address instead of a shared proxy address.
  if (process.env.NODE_ENV === "production") {
    app.set("trust proxy", 2);
  }

  // Correlation id for every request: echoed in X-Request-Id and attached to every log line it causes.
  app.use((req, res, next) => {
    const requestId = randomUUID();
    res.setHeader("X-Request-Id", requestId);
    const started = performance.now();
    res.on("finish", () => {
      // req.path is router-relative by now; originalUrl still has the full path.
      if (req.originalUrl.split("?")[0] === "/api/health") return;
      withLogContext({ requestId }, () =>
        logEvent("http_request", {
          method: req.method,
          // Route pattern, not the URL: keeps query strings and ids out of the log.
          route: req.route?.path ? `${req.baseUrl}${req.route.path}` : req.baseUrl || req.path,
          status: res.statusCode,
          ms: Math.round(performance.now() - started),
        })
      );
    });
    withLogContext({ requestId }, next);
  });

  app.use(helmet());
  app.use(cors({
    origin(origin, callback) {
      callback(null, isAllowedOrigin(origin));
    },
    credentials: true,
  }));
  // Before anything touches the database (sessions, auth): a clear 503 instead of a crash or a 500.
  app.use("/api", (req, res, next) => {
    if (req.path === "/health" || isDatabaseReady()) return next();
    res.setHeader("Retry-After", "10");
    res.status(503).json(DATABASE_UNAVAILABLE);
  });
  app.use(express.json({ limit: "2mb" }));
  app.use(parseCookies);
  app.use(attachAuthContext);
  app.use(requireTrustedOrigin);

  app.get("/", (_req, res) => {
    res.json({ ok: true, service: "DecoDoc API" });
  });

  app.use("/api/auth", authLimiter, authRouter);
  app.use("/api", apiRouter);

  app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    if (isDatabaseConnectionError(err)) {
      logEvent("database_unavailable", errorFields(err), "error");
      res.setHeader("Retry-After", "10");
      return res.status(503).json(DATABASE_UNAVAILABLE);
    }

    const isClientError =
      (err instanceof HttpError && err.status < 500) || err instanceof ZodError || err instanceof multer.MulterError;
    if (!isClientError) {
      logEvent("request_error", errorFields(err), "error");
      console.error("Unhandled server error:", err);
    }

    if (err instanceof HttpError) {
      return res.status(err.status).json({
        error: err.code,
        message: err.message,
        ...err.details,
      });
    }

    if (err instanceof ZodError) {
      const message = err.errors[0]?.message ?? "Invalid request.";
      return res.status(400).json({ error: "VALIDATION_ERROR", message });
    }

    if (err instanceof multer.MulterError) {
      const status = err.code === "LIMIT_FILE_SIZE" ? 413 : 400;
      const message =
        err.code === "LIMIT_FILE_SIZE" ? "PDF exceeds the 30 MB upload limit." : err.message;
      return res.status(status).json({ error: err.code, message });
    }

    const isProduction = process.env.NODE_ENV === "production";
    const status = typeof (err as { status?: number }).status === "number" ? (err as { status: number }).status : 500;
    const message = err instanceof Error ? err.message : "An unexpected server error occurred.";
    res.status(status).json({
      error: isProduction && status >= 500 ? "INTERNAL_ERROR" : message || "INTERNAL_ERROR",
      message:
        isProduction && status >= 500
          ? "An unexpected error occurred. Please try again."
          : message || "An unexpected server error occurred.",
    });
  });

  return app;
}
