import { AsyncLocalStorage } from "node:async_hooks";

/**
 * Structured JSON logging with a correlation id.
 *
 * Every event carries the current requestId (HTTP) and/or jobId (analysis job) from async context, so
 * one analysis can be followed from request to LLM call to result. Never pass secrets, prompts, or paper
 * text: log ids, counts, timings and provider names only.
 */
export type LogContext = { requestId?: string; jobId?: string };
export type LogLevel = "info" | "warn" | "error";
type LogValue = string | number | boolean | null | undefined;

const context = new AsyncLocalStorage<LogContext>();

export function withLogContext<T>(extra: LogContext, run: () => T): T {
  return context.run({ ...context.getStore(), ...extra }, run);
}

export function currentLogContext(): LogContext {
  return context.getStore() ?? {};
}

let sink: (line: string, level: LogLevel) => void = (line, level) => {
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.log(line);
};

/** For tests. */
export function setLogSink(next: (line: string, level: LogLevel) => void) {
  sink = next;
}

export function logEvent(event: string, fields: Record<string, LogValue> = {}, level: LogLevel = "info"): void {
  const entry: Record<string, LogValue> = { ts: new Date().toISOString(), level, event, ...currentLogContext() };
  for (const [key, value] of Object.entries(fields)) {
    if (value !== undefined) entry[key] = value;
  }
  sink(JSON.stringify(entry), level);
}

/** A short, log-safe description of an error: its code and class, never a stack or payload. */
export function errorFields(error: unknown): { errorCode?: string; errorType: string } {
  const code = (error as { code?: unknown })?.code;
  return {
    errorCode: typeof code === "string" ? code : undefined,
    errorType: error instanceof Error ? error.constructor.name : typeof error,
  };
}
