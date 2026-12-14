import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import type { AnalyzeResponse } from "@decodoc/shared";
import { api, type UsageStatus } from "./lib/api";
import { useAuth } from "./lib/auth-context";
import { usePathname } from "./lib/auth-nav";
import { navigatePage, navigatePaper, parseAppRoute } from "./lib/routes";
import { useAnalysis } from "./hooks/use-analysis";
import { useLibrary } from "./hooks/use-library";
import { useStudySync } from "./hooks/use-study-sync";
import { LoginRequiredModal } from "./components/auth/LoginRequiredModal";
import { AnalysisLoadingOverlay } from "./components/ui/analysis-loading-overlay";
import { AppShell } from "./layouts/AppShell";
import { HomePage } from "./pages/HomePage";
import { LibraryPage } from "./pages/LibraryPage";
// The paper view carries the chart library; load it with the first paper, not with the home page.
const DemoPage = lazy(() =>
  import("./pages/DemoPage").then((m) => ({ default: m.DemoPage })),
);
const PaperDetailPage = lazy(() =>
  import("./pages/PaperDetailPage").then((m) => ({
    default: m.PaperDetailPage,
  })),
);
import { NotFoundPage } from "./pages/NotFoundPage";
import { PaperDetailSkeleton } from "./pages/PaperDetailSkeleton";
import { ReviewPage } from "./pages/ReviewPage";
import { SearchPage } from "./pages/SearchPage";

export function App() {
  const { isSignedIn } = useAuth();
  const route = parseAppRoute(usePathname());
  const [usage, setUsage] = useState<UsageStatus | null>(null);
  const [loginModalOpen, setLoginModalOpen] = useState(false);
  const library = useLibrary(isSignedIn);
  useStudySync(isSignedIn);

  const refreshUsage = useCallback(async () => {
    try {
      setUsage(await api.usage());
    } catch {
      // API may be offline during local dev without Postgres.
    }
  }, []);

  useEffect(() => {
    void refreshUsage();
  }, [refreshUsage, isSignedIn]);

  const { rememberRecent } = library;
  const onResult = useCallback(
    async (response: AnalyzeResponse) => {
      await rememberRecent(response);
    },
    [rememberRecent],
  );

  const analysis = useAnalysis({
    isSignedIn,
    onResult,
    onUsageChange: refreshUsage,
    onLoginRequired: () => setLoginModalOpen(true),
  });

  const { result, busy, loadingPaperId, openPaper } = analysis;
  const routePaperId = route.page === "paper" ? route.paperId : null;
  const loadedPaperId = result?.paper.id ?? null;

  // Load the paper named in the URL (deep links, back/forward, library clicks). A running analysis
  // navigates to its own paper when it finishes, so nothing is fetched while one is in flight.
  useEffect(() => {
    if (!routePaperId || busy) return;
    if (loadedPaperId === routePaperId || loadingPaperId === routePaperId)
      return;
    void openPaper(routePaperId);
  }, [routePaperId, busy, loadedPaperId, loadingPaperId, openPaper]);

  const activeResult =
    result && routePaperId === result.paper.id ? result : null;

  // Analyses started outside the home form run from the home page, where a failure is shown next to
  // the filled-in input; success opens the paper as usual.
  const analyzeFromElsewhere = (
    input: Parameters<typeof analysis.analyzeInput>[0],
  ) => {
    navigatePage("home");
    void analysis.analyzeInput(input);
  };

  return (
    <div className="relative min-h-screen bg-[var(--color-blush-paper)] font-sans text-[var(--color-carbon-ink)]">
      <AppShell activePage={route.page} usage={usage}>
        {route.page === "home" && (
          <HomePage
            {...analysis.form}
            busy={busy}
            error={analysis.error}
            usage={usage}
            isSignedIn={isSignedIn}
            onAnalyze={() => void analysis.analyze()}
          />
        )}

        {route.page === "library" && (
          <LibraryPage
            saved={library.saved}
            recents={library.recents}
            isSignedIn={isSignedIn}
            onOpenPaper={(paper) => navigatePaper(paper.id)}
            onNavigateHome={() => navigatePage("home")}
            onAnalyze={analyzeFromElsewhere}
            busy={busy}
          />
        )}

        {route.page === "search" && <SearchPage />}

        {route.page === "review" && <ReviewPage />}

        {route.page === "demo" && (
          <Suspense fallback={<PaperDetailSkeleton />}>
            <DemoPage
              arxivId={route.arxivId}
              isSignedIn={isSignedIn}
              onAnalyze={(arxivId) =>
                analyzeFromElsewhere({ mode: "arxiv", value: arxivId })
              }
              onNavigateHome={() => navigatePage("home")}
            />
          </Suspense>
        )}

        {route.page === "not-found" && (
          <NotFoundPage onNavigateHome={() => navigatePage("home")} />
        )}

        {route.page === "paper" && !activeResult && <PaperDetailSkeleton />}

        {route.page === "paper" && activeResult && (
          <Suspense fallback={<PaperDetailSkeleton />}>
            <PaperDetailPage
              key={activeResult.paper.id}
              result={activeResult}
              isBookmarked={library.saved.some(
                (p) => p.id === activeResult.paper.id,
              )}
              isSignedIn={isSignedIn}
              onToggleBookmark={() =>
                void library.toggleBookmark(activeResult.paper)
              }
              onBack={() => navigatePage("library")}
            />
          </Suspense>
        )}
      </AppShell>

      <LoginRequiredModal
        open={loginModalOpen}
        onClose={() => setLoginModalOpen(false)}
      />

      <AnalysisLoadingOverlay
        visible={busy}
        stage={analysis.stage}
        onCancel={analysis.stop}
      />
    </div>
  );
}
