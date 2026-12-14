import { navigateTo, paperIdFromPath, paperPath } from "./auth-nav";

export type AppRoute =
  | { page: "home" }
  | { page: "library" }
  | { page: "search" }
  | { page: "review" }
  | { page: "paper"; paperId: string }
  | { page: "demo"; arxivId: string }
  | { page: "not-found" };

export type NavPage = "home" | "library" | "search" | "review";

export const ROUTE_PATHS: Record<NavPage, string> = {
  home: "/",
  library: "/library",
  search: "/search",
  review: "/review",
};

/** Sample analyses bundled with the client, so visitors see a full result instantly. */
export function demoPath(arxivId: string): string {
  return `/demo/${encodeURIComponent(arxivId)}`;
}

export function parseAppRoute(pathname: string): AppRoute {
  const paperId = paperIdFromPath(pathname);
  if (paperId) return { page: "paper", paperId };
  const demo = pathname.match(/^\/demo\/([0-9]{4}\.[0-9]{4,5})\/?$/);
  if (demo?.[1]) return { page: "demo", arxivId: demo[1] };
  const clean = pathname.replace(/\/+$/, "") || "/";
  if (clean === ROUTE_PATHS.library) return { page: "library" };
  if (clean === ROUTE_PATHS.search) return { page: "search" };
  if (clean === ROUTE_PATHS.review) return { page: "review" };
  if (clean === ROUTE_PATHS.home) return { page: "home" };
  return { page: "not-found" };
}

export function navigatePage(page: NavPage) {
  navigateTo(ROUTE_PATHS[page]);
  window.scrollTo({ top: 0 });
}

export function navigateDemo(arxivId: string) {
  navigateTo(demoPath(arxivId));
  window.scrollTo({ top: 0 });
}

export function navigatePaper(id: string) {
  navigateTo(paperPath(id));
  window.scrollTo({ top: 0 });
}

/** Swaps the current paper URL for its canonical id without adding a history entry. */
export function replacePaperPath(id: string) {
  const path = paperPath(id);
  if (window.location.pathname === path) return;
  window.history.replaceState({}, "", path);
  window.dispatchEvent(new PopStateEvent("popstate"));
}
