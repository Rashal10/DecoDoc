import { useEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, Bookmark, ChevronRight, Clock, Columns3, Loader2, Search, Tag, X } from "lucide-react";
import type { AnalyzeResponse, ComparisonRow, Paper, SubjectDomain } from "@decodoc/shared";
import { ComparePanel } from "../components/library/ComparePanel";
import { LibraryTransfer } from "../components/library/LibraryTransfer";
import { ReadingList } from "../components/library/ReadingList";
import type { AnalysisRequest } from "../components/library/ReadingList";
import { PaperCard } from "../components/library/PaperCard";
import { api } from "../lib/api";
import { DEFAULT_FILTER, domainsIn, filterPapers, type LibraryFilter, type LibrarySort } from "../lib/library-filter";
import { tagVocabulary, useTags } from "../lib/tags-store";
import { cn } from "../lib/utils";

type EmptyStateProps = {
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  text: string;
  action?: React.ReactNode;
};

function EmptyState({ icon: Icon, title, text, action }: EmptyStateProps) {
  return (
    <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-[var(--color-border-strong)] p-10 text-center">
      <Icon className="mb-4 h-10 w-10 text-[var(--color-fossil-gray)]" aria-hidden />
      <h3 className="text-body-lg font-semibold mb-1">{title}</h3>
      <p className="text-caption text-[var(--color-fossil-gray)] leading-relaxed max-w-xs mb-4">{text}</p>
      {action}
    </div>
  );
}

const SORT_LABELS: Record<LibrarySort, string> = {
  recent: "Most recent",
  title: "Title A–Z",
  "year-desc": "Newest paper",
  "year-asc": "Oldest paper",
};

const DOMAIN_LABELS: Record<SubjectDomain, string> = {
  cs: "Computer science",
  math: "Math",
  biology: "Biology",
  chemistry: "Chemistry",
  physics: "Physics",
  general: "General",
};

const RECENTS_PAGE = 10;
const MAX_COMPARE = 4;

type LibraryPageProps = {
  saved: Paper[];
  recents: AnalyzeResponse[];
  isSignedIn: boolean;
  onOpenPaper: (paper: Paper) => void;
  onNavigateHome: () => void;
  /** Analyzes a paper from the reading list. */
  onAnalyze: (input: AnalysisRequest) => void;
  /** An analysis is running, so reading-list buttons wait. */
  busy?: boolean;
};

export function LibraryPage({ saved, recents, isSignedIn, onOpenPaper, onNavigateHome, onAnalyze, busy = false }: LibraryPageProps) {
  const [filter, setFilter] = useState<LibraryFilter>(DEFAULT_FILTER);
  const [recentLimit, setRecentLimit] = useState(RECENTS_PAGE);
  const { tags } = useTags();

  const recentPapers = useMemo(() => recents.map((r) => r.paper), [recents]);
  const domains = useMemo(() => domainsIn([...saved, ...recentPapers]), [saved, recentPapers]);
  const collections = useMemo(() => tagVocabulary(tags), [tags]);
  const shownSaved = useMemo(() => filterPapers(saved, filter, tags), [saved, filter, tags]);
  const shownRecents = useMemo(() => filterPapers(recentPapers, filter, tags), [recentPapers, filter, tags]);
  const isFiltering = filter.query.trim() !== "" || filter.domain !== "all" || filter.tag !== null;
  const knownIds = useMemo(() => new Set([...saved, ...recentPapers].map((p) => p.id)), [saved, recentPapers]);
  const hasAnything = saved.length > 0 || recentPapers.length > 0;

  const [comparing, setComparing] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [comparison, setComparison] = useState<ComparisonRow[] | null>(null);
  const [compareBusy, setCompareBusy] = useState(false);
  const [compareError, setCompareError] = useState("");
  const compareRequest = useRef<AbortController | null>(null);

  useEffect(() => () => compareRequest.current?.abort(), []);

  const toggleSelected = (paper: Paper) =>
    setSelected((ids) =>
      ids.includes(paper.id) ? ids.filter((id) => id !== paper.id) : ids.length < MAX_COMPARE ? [...ids, paper.id] : ids
    );

  const exitCompare = () => {
    compareRequest.current?.abort();
    setComparing(false);
    setSelected([]);
    setCompareBusy(false);
    setCompareError("");
  };

  const runCompare = async () => {
    if (selected.length < 2) return;
    compareRequest.current?.abort();
    const controller = new AbortController();
    compareRequest.current = controller;
    setCompareBusy(true);
    setCompareError("");
    try {
      const { rows } = await api.compare(selected, controller.signal);
      setComparison(rows);
      setComparing(false);
      setSelected([]);
    } catch (err) {
      if (controller.signal.aborted) return;
      setCompareError(err instanceof Error ? err.message : "Comparison failed. Please try again.");
    } finally {
      if (compareRequest.current === controller) setCompareBusy(false);
    }
  };

  const selectionFor = (paper: Paper) =>
    comparing
      ? { selected: selected.includes(paper.id), disabled: selected.length >= MAX_COMPARE, onToggle: toggleSelected }
      : undefined;

  const update = (patch: Partial<LibraryFilter>) => {
    setFilter((f) => ({ ...f, ...patch }));
    setRecentLimit(RECENTS_PAGE);
  };

  const noMatches = (
    <EmptyState
      icon={Search}
      title="No matches"
      text="Nothing in this list matches your search or filter."
      action={
        <button type="button" className="btn-ghost" onClick={() => update(DEFAULT_FILTER)}>
          Clear filters
        </button>
      }
    />
  );

  return (
    <div className="mx-auto max-w-6xl px-4 py-16 md:py-24 flex flex-col gap-10">
      <div>
        <nav aria-label="Breadcrumb" className="mb-3 flex items-center gap-1 text-caption text-[var(--color-fossil-gray)]">
          <button type="button" onClick={onNavigateHome} className="hover:text-[var(--color-carbon-ink)] transition-colors">
            Home
          </button>
          <ChevronRight className="h-3.5 w-3.5" aria-hidden />
          <span className="text-[var(--color-carbon-ink)] font-medium">Library</span>
        </nav>
        <div className="flex flex-wrap items-end justify-between gap-4">
          <h1 className="text-heading font-semibold tracking-tight">Research Library</h1>
          <LibraryTransfer saved={saved} recents={recentPapers} knownIds={knownIds} />
        </div>
        <p className="mt-2 text-body text-[var(--color-fossil-gray)] max-w-lg">
          {isSignedIn
            ? "Bookmarks sync to your account. Recently viewed papers stay in this browser."
            : "Bookmarks and recents are stored in this browser. Sign in to sync bookmarks across devices."}
        </p>
      </div>

      {hasAnything && (
        <div className="library-toolbar">
          <label className="library-search">
            <Search className="h-4 w-4 shrink-0" aria-hidden />
            <span className="sr-only">Search your library</span>
            <input
              type="search"
              value={filter.query}
              onChange={(e) => update({ query: e.target.value })}
              placeholder="Search by title, author, year…"
            />
            {filter.query ? (
              <button type="button" onClick={() => update({ query: "" })} aria-label="Clear search">
                <X className="h-4 w-4" aria-hidden />
              </button>
            ) : null}
          </label>

          <label className="library-sort">
            <span className="sr-only">Sort papers</span>
            <select value={filter.sort} onChange={(e) => update({ sort: e.target.value as LibrarySort })}>
              {(Object.keys(SORT_LABELS) as LibrarySort[]).map((key) => (
                <option key={key} value={key}>
                  {SORT_LABELS[key]}
                </option>
              ))}
            </select>
          </label>

          {saved.length + recentPapers.length > 1 && (
            <button
              type="button"
              className={cn("library-chip", comparing && "is-active")}
              aria-pressed={comparing}
              onClick={() => (comparing ? exitCompare() : setComparing(true))}
            >
              <Columns3 className="mr-1 inline h-3.5 w-3.5" aria-hidden />
              {comparing ? "Cancel compare" : "Compare papers"}
            </button>
          )}

          {collections.length > 0 && (
            <div className="library-chips" role="group" aria-label="Filter by collection">
              <Tag className="h-3.5 w-3.5 text-[var(--color-fossil-gray)]" aria-hidden />
              {collections.map(({ tag, count }) => {
                const active = filter.tag?.toLowerCase() === tag.toLowerCase();
                return (
                  <button
                    key={tag}
                    type="button"
                    className={cn("library-chip", active && "is-active")}
                    aria-pressed={active}
                    onClick={() => update({ tag: active ? null : tag })}
                  >
                    {tag} <span className="library-chip-count">{count}</span>
                  </button>
                );
              })}
            </div>
          )}

          {domains.length > 1 && (
            <div className="library-chips" role="group" aria-label="Filter by subject">
              <button
                type="button"
                className={cn("library-chip", filter.domain === "all" && "is-active")}
                aria-pressed={filter.domain === "all"}
                onClick={() => update({ domain: "all" })}
              >
                All
              </button>
              {domains.map((d) => (
                <button
                  key={d}
                  type="button"
                  className={cn("library-chip", filter.domain === d && "is-active")}
                  aria-pressed={filter.domain === d}
                  onClick={() => update({ domain: d })}
                >
                  {DOMAIN_LABELS[d]}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {comparing && (
        <div className="compare-bar-sticky" role="region" aria-label="Compare selection">
          <span className="text-caption">
            {selected.length === 0
              ? `Select 2 to ${MAX_COMPARE} papers to compare.`
              : `${selected.length} of ${MAX_COMPARE} selected`}
          </span>
          {compareError ? (
            <span role="alert" className="inline-flex items-center gap-1.5 text-caption text-[var(--color-danger)]">
              <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden />
              {compareError}
            </span>
          ) : null}
          <button type="button" className="glass-button" disabled={selected.length < 2 || compareBusy} onClick={() => void runCompare()}>
            {compareBusy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Columns3 className="h-4 w-4" aria-hidden />}
            {compareBusy ? "Comparing…" : "Compare"}
          </button>
        </div>
      )}

      {comparison && comparison.length > 0 && <ComparePanel rows={comparison} onClose={() => setComparison(null)} />}

      <div className="grid gap-12 lg:grid-cols-2">
        <section aria-labelledby="library-saved">
          <h2 id="library-saved" className="text-subheading font-semibold mb-6 flex items-center gap-2">
            <Bookmark className="h-5 w-5 text-[var(--color-pumpkin-orange)]" aria-hidden />
            Bookmarked
            <span className="library-count">{isFiltering && saved.length > 0 ? `${shownSaved.length} of ${saved.length}` : saved.length}</span>
          </h2>
          {saved.length === 0 ? (
            <EmptyState
              icon={Bookmark}
              title="No bookmarks yet"
              text="Save any analyzed paper to build your personal research library."
              action={
                <button type="button" className="btn-ghost" onClick={onNavigateHome}>
                  Analyze your first paper
                </button>
              }
            />
          ) : shownSaved.length === 0 ? (
            noMatches
          ) : (
            <div className="space-y-4">
              {shownSaved.map((paper) => (
                <PaperCard key={paper.id} paper={paper} onOpen={onOpenPaper} selection={selectionFor(paper)} tags={tags[paper.id]} />
              ))}
            </div>
          )}
        </section>

        <section aria-labelledby="library-recent">
          <h2 id="library-recent" className="text-subheading font-semibold mb-6 flex items-center gap-2">
            <Clock className="h-5 w-5 text-[var(--color-signal-blue)]" aria-hidden />
            Recently viewed
            <span className="library-count">
              {isFiltering && recentPapers.length > 0
                ? `${shownRecents.length} of ${recentPapers.length}`
                : recentPapers.length}
            </span>
          </h2>
          {recentPapers.length === 0 ? (
            <EmptyState
              icon={Clock}
              title="No recents yet"
              text="Papers you analyze will appear here for quick access."
            />
          ) : shownRecents.length === 0 ? (
            noMatches
          ) : (
            <div className="space-y-4">
              {shownRecents.slice(0, recentLimit).map((paper) => (
                <PaperCard key={paper.id} paper={paper} onOpen={onOpenPaper} selection={selectionFor(paper)} tags={tags[paper.id]} />
              ))}
              {shownRecents.length > recentLimit && (
                <button
                  type="button"
                  className="btn-ghost w-full justify-center"
                  onClick={() => setRecentLimit((n) => n + RECENTS_PAGE)}
                >
                  Show {Math.min(RECENTS_PAGE, shownRecents.length - recentLimit)} more
                </button>
              )}
            </div>
          )}
        </section>
      </div>

      <ReadingList knownIds={knownIds} busy={busy} onAnalyze={onAnalyze} />
    </div>
  );
}
