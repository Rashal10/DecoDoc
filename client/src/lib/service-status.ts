import { useSyncExternalStore } from "react";

/**
 * Whether the API is reachable. Set from API responses as they happen, so one failed request is
 * enough to show the banner, and the banner's own health checks clear it.
 *
 * - "database": the API answered, but its database is unreachable (503 DATABASE_UNAVAILABLE).
 * - "offline":  the API itself did not answer (network error, or the dev proxy's bare 5xx).
 */
export type ServiceProblem = "database" | "offline" | null;

let problem: ServiceProblem = null;
const listeners = new Set<() => void>();

function set(next: ServiceProblem) {
  if (next === problem) return;
  problem = next;
  for (const listener of listeners) listener();
}

export function reportServiceProblem(kind: Exclude<ServiceProblem, null>) {
  set(kind);
}

export function reportServiceOk() {
  set(null);
}

export function getServiceProblem(): ServiceProblem {
  return problem;
}

export function subscribeServiceStatus(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useServiceProblem(): ServiceProblem {
  return useSyncExternalStore(subscribeServiceStatus, getServiceProblem, () => null);
}

/** Classifies a non-OK API response. Returns null when the failure says nothing about availability. */
export function problemFromResponse(status: number, body: { error?: unknown } | null): ServiceProblem {
  if (body?.error === "DATABASE_UNAVAILABLE") return "database";
  // A real API error always carries an `error` code; a bare 5xx comes from a proxy or gateway.
  if (status >= 500 && !body?.error) return "offline";
  if (status === 502 || status === 504) return "offline";
  return null;
}
