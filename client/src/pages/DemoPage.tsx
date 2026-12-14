import { useEffect, useState } from "react";
import { ArrowRight, Sparkles } from "lucide-react";
import type { AnalyzeResponse, PaperSource } from "@decodoc/shared";
import { EXAMPLE_ARXIV_PAPERS, isCurrentAnalysis } from "@decodoc/shared";
import { navigateDemo } from "../lib/routes";
import { NotFoundPage } from "./NotFoundPage";
import { PaperDetailPage } from "./PaperDetailPage";
import { PaperDetailSkeleton } from "./PaperDetailSkeleton";

/** A bundled sample: the analysis plus the paper text its quotes point into. */
export type DemoBundle = AnalyzeResponse & { source: PaperSource | null };

export function isDemoPaper(arxivId: string): boolean {
  return EXAMPLE_ARXIV_PAPERS.some((paper) => paper.arxivId === arxivId);
}

// Fetched once per visit; switching between samples is instant after the first view.
const cache = new Map<string, Promise<DemoBundle>>();

export function loadDemo(arxivId: string): Promise<DemoBundle> {
  let pending = cache.get(arxivId);
  if (!pending) {
    pending = fetch(`/demo/${encodeURIComponent(arxivId)}.json`).then(async (res) => {
      if (!res.ok) throw new Error(`Sample ${arxivId} is missing (${res.status}).`);
      const bundle = (await res.json()) as DemoBundle;
      if (!isCurrentAnalysis(bundle.analysis)) throw new Error("Sample is out of date.");
      return bundle;
    });
    pending.catch(() => cache.delete(arxivId));
    cache.set(arxivId, pending);
  }
  return pending;
}

type DemoPageProps = {
  arxivId: string;
  isSignedIn: boolean;
  /** Runs a real analysis of this paper (the result replaces the sample). */
  onAnalyze: (arxivId: string) => void;
  onNavigateHome: () => void;
};

/**
 * A full DecoDoc result with no account and no wait: the analyses of the example papers ship with
 * the client as static files, so this page works even when the API is down.
 */
export function DemoPage({ arxivId, isSignedIn, onAnalyze, onNavigateHome }: DemoPageProps) {
  const [bundle, setBundle] = useState<DemoBundle | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let live = true;
    setBundle(null);
    setFailed(false);
    if (!isDemoPaper(arxivId)) {
      setFailed(true);
      return;
    }
    loadDemo(arxivId)
      .then((loaded) => live && setBundle(loaded))
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [arxivId]);

  if (failed) return <NotFoundPage onNavigateHome={onNavigateHome} />;
  if (!bundle) return <PaperDetailSkeleton />;

  const others = EXAMPLE_ARXIV_PAPERS.filter((paper) => paper.arxivId !== arxivId);

  return (
    <PaperDetailPage
      key={arxivId}
      result={{ paper: bundle.paper, analysis: bundle.analysis }}
      isBookmarked={false}
      isSignedIn={isSignedIn}
      onBack={onNavigateHome}
      onToggleBookmark={() => undefined}
      loadSource={async () => bundle.source}
      sampleBanner={
        <div className="sample-banner" role="note">
          <Sparkles className="sample-banner-icon" aria-hidden />
          <div className="sample-banner-text">
            <p className="sample-banner-title">Sample analysis · no account needed</p>
            <p className="sample-banner-sub">
              This is a real DecoDoc result, saved so it opens instantly. Click any <em>Sources</em> chip to see the
              passage it came from. More samples:{" "}
              {others.map((paper, i) => (
                <span key={paper.arxivId}>
                  <button type="button" className="sample-banner-link" onClick={() => navigateDemo(paper.arxivId)}>
                    {paper.label}
                  </button>
                  {i < others.length - 1 ? ", " : ""}
                </span>
              ))}
            </p>
          </div>
          <button type="button" className="sample-banner-cta" onClick={() => onAnalyze(arxivId)}>
            Analyze it yourself
            <ArrowRight className="h-4 w-4" aria-hidden />
          </button>
        </div>
      }
    />
  );
}
