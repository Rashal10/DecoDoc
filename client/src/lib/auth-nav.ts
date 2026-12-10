import { useSyncExternalStore } from "react";

function subscribeToPath(callback: () => void) {
  window.addEventListener("popstate", callback);
  return () => window.removeEventListener("popstate", callback);
}

function getPathname() {
  return window.location.pathname;
}

/** Reactive pathname for lightweight SPA routing (no react-router). */
export function usePathname() {
  return useSyncExternalStore(subscribeToPath, getPathname, () => "/");
}

const RETURN_TO_KEY = "decodoc_return_to";

function isAuthPath(pathname: string): boolean {
  return [SIGN_IN_PATH, SIGN_UP_PATH, FORGOT_PASSWORD_PATH, RESET_PASSWORD_PATH].includes(pathname);
}

/** Same-site relative paths only; mirrors the server's returnTo check. */
export function safeReturnPath(value: string | null | undefined): string | null {
  if (!value || !value.startsWith("/") || value.startsWith("//") || value.includes("\\")) return null;
  const pathname = value.split(/[?#]/)[0] ?? "";
  if (isAuthPath(pathname)) return null;
  return value;
}

function rememberReturnPath() {
  try {
    const current = `${window.location.pathname}${window.location.search}`;
    const safe = safeReturnPath(current);
    if (safe) window.sessionStorage.setItem(RETURN_TO_KEY, safe);
  } catch {
    // Storage can be unavailable (private mode); returning home is a fine fallback.
  }
}

/** Where to go after signing in: the page the visitor left to sign in, or home. */
export function postAuthPath(): string {
  try {
    return safeReturnPath(window.sessionStorage.getItem(RETURN_TO_KEY)) ?? "/";
  } catch {
    return "/";
  }
}

export function navigateAfterAuth() {
  const target = postAuthPath();
  try {
    window.sessionStorage.removeItem(RETURN_TO_KEY);
  } catch {
    // ignore
  }
  navigateTo(target);
}

/**
 * Google OAuth start URL that brings the visitor back to where they were: the given path (e.g. the
 * page a sign-in modal opened over), or the page they left to reach the sign-in screen.
 */
export function googleSignInPath(returnTo?: string): string {
  const target = safeReturnPath(returnTo) ?? postAuthPath();
  return target === "/" ? "/api/auth/google" : `/api/auth/google?returnTo=${encodeURIComponent(target)}`;
}

export function navigateTo(path: string) {
  if (window.location.pathname === path) return;
  if (isAuthPath(path) && !isAuthPath(window.location.pathname)) rememberReturnPath();
  window.history.pushState({}, "", path);
  window.dispatchEvent(new PopStateEvent("popstate"));
}

export function navigateHome() {
  navigateTo("/");
}

export function paperPath(id: string): string {
  return `/paper/${encodeURIComponent(id)}`;
}

export function paperIdFromPath(pathname: string): string | null {
  const match = pathname.match(/^\/paper\/([^/]+)$/);
  if (!match?.[1]) return null;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return null;
  }
}

export const SIGN_IN_PATH = "/sign-in";
export const SIGN_UP_PATH = "/sign-up";
export const FORGOT_PASSWORD_PATH = "/forgot-password";
export const RESET_PASSWORD_PATH = "/reset-password";
