import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { EvidenceQuote, PaperSource } from "@decodoc/shared";
import { ExternalLink, FileText, Loader2, Quote, X } from "lucide-react";
import { cn } from "../../lib/utils";

type Status = "idle" | "loading" | "ready" | "missing" | "error";

type SourceViewerValue = {
  /** Opens the paper text at this quote, highlighted. */
  open: (quote: EvidenceQuote) => void;
};

const SourceViewerContext = createContext<SourceViewerValue | null>(null);

/** Null outside a provider, so analysis views also render where no source is available. */
export function useSourceViewer(): SourceViewerValue | null {
  return useContext(SourceViewerContext);
}

export function pageLabel(quote: EvidenceQuote): string {
  return quote.page ? `p. ${quote.page}` : "abstract";
}

/**
 * Owns the source panel for one paper. `loadSource` is called the first time a quote is opened;
 * it resolves to null when no source text was kept for this analysis.
 */
export function SourceViewerProvider({
  title,
  loadSource,
  children,
}: {
  title: string;
  loadSource: () => Promise<PaperSource | null>;
  children: ReactNode;
}) {
  const [target, setTarget] = useState<EvidenceQuote | null>(null);
  const [source, setSource] = useState<PaperSource | null>(null);
  const [status, setStatus] = useState<Status>("idle");
  // Mirrors `status` so two quick clicks never start two loads.
  const statusRef = useRef<Status>("idle");
  const update = (next: Status) => {
    statusRef.current = next;
    setStatus(next);
  };
  const loader = useRef(loadSource);
  loader.current = loadSource;
  const returnFocus = useRef<HTMLElement | null>(null);

  const ensureLoaded = useCallback(() => {
    if (statusRef.current !== "idle" && statusRef.current !== "error") return;
    update("loading");
    loader
      .current()
      .then((loaded) => {
        setSource(loaded);
        update(loaded ? "ready" : "missing");
      })
      .catch(() => update("error"));
  }, []);

  const open = useCallback(
    (quote: EvidenceQuote) => {
      returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      setTarget(quote);
      ensureLoaded();
    },
    [ensureLoaded]
  );

  const close = useCallback(() => {
    setTarget(null);
    returnFocus.current?.focus();
  }, []);

  const value = useMemo(() => ({ open }), [open]);

  return (
    <SourceViewerContext.Provider value={value}>
      {children}
      {target && (
        <SourcePanel
          title={title}
          target={target}
          source={source}
          status={status}
          onRetry={ensureLoaded}
          onClose={close}
        />
      )}
    </SourceViewerContext.Provider>
  );
}

/** The page text with the quoted passage wrapped in <mark>. */
function PageText({ text, quote }: { text: string; quote?: string }) {
  const at = quote ? text.indexOf(quote) : -1;
  if (!quote || at < 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, at)}
      <mark className="source-mark" data-source-mark>
        {quote}
      </mark>
      {text.slice(at + quote.length)}
    </>
  );
}

function SourcePanel({
  title,
  target,
  source,
  status,
  onRetry,
  onClose,
}: {
  title: string;
  target: EvidenceQuote;
  source: PaperSource | null;
  status: Status;
  onRetry: () => void;
  onClose: () => void;
}) {
  const closeRef = useRef<HTMLButtonElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const targetPage = target.page ? target.page - 1 : source?.pages.findIndex((page) => page.includes(target.quote)) ?? 0;

  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
    };
  }, [onClose]);

  // Bring the highlighted passage into view once the text is on screen (and on every new quote).
  useEffect(() => {
    if (status !== "ready") return;
    const id = window.requestAnimationFrame(() => {
      const mark = bodyRef.current?.querySelector<HTMLElement>("[data-source-mark]");
      const page = bodyRef.current?.querySelector<HTMLElement>(`[data-source-page="${targetPage}"]`);
      (mark ?? page)?.scrollIntoView({ block: "center" });
    });
    return () => window.cancelAnimationFrame(id);
  }, [status, target, targetPage]);

  const pdfHref = source?.pdfUrl ? `${source.pdfUrl}${target.page ? `#page=${target.page}` : ""}` : null;

  return (
    <div className="source-overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <aside className="source-panel" role="dialog" aria-modal="true" aria-labelledby="source-panel-title">
        <header className="source-panel-head">
          <div className="min-w-0">
            <p className="source-panel-kicker">
              <FileText className="h-3.5 w-3.5" aria-hidden /> Source · {pageLabel(target)}
            </p>
            <h2 id="source-panel-title" className="source-panel-title">
              {title}
            </h2>
          </div>
          <button ref={closeRef} type="button" className="source-panel-close" onClick={onClose} aria-label="Close source">
            <X className="h-4 w-4" aria-hidden />
          </button>
        </header>

        <blockquote className="source-panel-quote">
          <Quote className="h-4 w-4 shrink-0" aria-hidden />
          <span>{target.quote}</span>
        </blockquote>

        {pdfHref && (
          <a className="source-panel-pdf" href={pdfHref} target="_blank" rel="noreferrer">
            Open the original PDF{target.page ? ` at page ${target.page}` : ""}
            <ExternalLink className="h-3.5 w-3.5" aria-hidden />
          </a>
        )}

        <div ref={bodyRef} className="source-panel-body" tabIndex={0} aria-label="Paper text">
          {status === "loading" && (
            <p className="source-panel-state">
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Loading the paper text…
            </p>
          )}
          {status === "missing" && (
            <p className="source-panel-state">
              The full text wasn't kept for this analysis, so only the quote is shown. Analyze the paper again to read it in
              context.
            </p>
          )}
          {status === "error" && (
            <p className="source-panel-state">
              Couldn't load the paper text.{" "}
              <button type="button" className="source-panel-retry" onClick={onRetry}>
                Try again
              </button>
            </p>
          )}
          {status === "ready" &&
            source?.pages.map((page, index) => (
              <section
                key={index}
                className={cn("source-page", index === targetPage && "is-target")}
                data-source-page={index}
                aria-label={source.kind === "pdf" ? `Page ${index + 1}` : "Abstract"}
              >
                <p className="source-page-label">{source.kind === "pdf" ? `Page ${index + 1}` : "Abstract"}</p>
                <p className="source-page-text">
                  <PageText text={page} quote={index === targetPage ? target.quote : undefined} />
                </p>
              </section>
            ))}
        </div>
        <p className="source-panel-foot">
          Quotes are checked against the text DecoDoc read from this paper. Any the paper doesn't contain are removed.
        </p>
      </aside>
    </div>
  );
}

/** "Sources" row under a summary section: one button per supporting quote. */
export function EvidenceLinks({ quotes, className }: { quotes?: EvidenceQuote[]; className?: string }) {
  const viewer = useSourceViewer();
  if (!viewer || !quotes?.length) return null;
  return (
    <div className={cn("evidence-links", className)}>
      <span className="evidence-links-label">Sources</span>
      {quotes.map((quote, index) => (
        <button
          key={index}
          type="button"
          className="evidence-chip"
          onClick={() => viewer.open(quote)}
          title={quote.quote}
        >
          <Quote className="h-3 w-3 shrink-0" aria-hidden />
          <span className="sr-only">Show source: </span>
          <span className="evidence-chip-text">{quote.quote}</span>
          <span className="evidence-chip-page">{pageLabel(quote)}</span>
        </button>
      ))}
    </div>
  );
}

/** One compact source link (flashcards). */
export function EvidenceLink({ quote }: { quote?: EvidenceQuote }) {
  const viewer = useSourceViewer();
  if (!viewer || !quote) return null;
  return (
    <button type="button" className="evidence-link" onClick={() => viewer.open(quote)} title={quote.quote}>
      <Quote className="h-3 w-3" aria-hidden />
      Source · {pageLabel(quote)}
    </button>
  );
}
