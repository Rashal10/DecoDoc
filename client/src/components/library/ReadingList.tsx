import { useMemo, useState } from "react";
import { ExternalLink, ListPlus, Search, Sparkles, Trash2, X } from "lucide-react";
import { removeFromReadingList, useReadingList } from "../../lib/reading-list";
import { analysisInputFor, type ImportedReference } from "../../lib/reference-import";
import { navigateTo } from "../../lib/auth-nav";

export type AnalysisRequest = NonNullable<ReturnType<typeof analysisInputFor>>;

const PAGE = 20;

function sourceLabel(input: AnalysisRequest): string {
  return input.mode === "arxiv" ? `arXiv ${input.value}` : input.mode === "doi" ? "DOI" : "Abstract";
}

/** Imported references waiting to be analyzed. Analyzed papers leave the list. */
export function ReadingList({
  knownIds,
  busy,
  onAnalyze,
}: {
  knownIds: Set<string>;
  busy: boolean;
  onAnalyze: (input: AnalysisRequest) => void;
}) {
  const all = useReadingList();
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(PAGE);
  // Papers analyzed since the import are in the library now.
  const list = useMemo(() => all.filter((ref) => !knownIds.has(ref.id)), [all, knownIds]);
  const shown = useMemo(() => {
    const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
    if (!terms.length) return list;
    return list.filter((ref) => {
      const text = `${ref.title} ${ref.authors.join(" ")} ${ref.year ?? ""} ${ref.venue ?? ""}`.toLowerCase();
      return terms.every((term) => text.includes(term));
    });
  }, [list, query]);

  if (!list.length) return null;

  const clearAll = () => {
    if (window.confirm(`Remove all ${list.length} papers from your reading list? Your library is not affected.`)) {
      void removeFromReadingList(list.map((ref) => ref.id));
    }
  };

  return (
    <section id="reading-list" aria-labelledby="reading-list-title" className="reading-list">
      <div className="reading-list-head">
        <h2 id="reading-list-title" className="text-subheading font-semibold flex items-center gap-2">
          <ListPlus className="h-5 w-5 text-[var(--color-pumpkin-orange)]" aria-hidden />
          Reading list
          <span className="library-count">{query ? `${shown.length} of ${list.length}` : list.length}</span>
        </h2>
        <div className="reading-list-tools">
          {list.length > 6 && (
            <label className="library-search reading-list-search">
              <Search className="h-4 w-4 shrink-0" aria-hidden />
              <span className="sr-only">Search your reading list</span>
              <input type="search" value={query} placeholder="Filter imported papers…" onChange={(e) => setQuery(e.target.value)} />
            </label>
          )}
          <button type="button" className="btn-ghost" onClick={clearAll}>
            <Trash2 className="h-4 w-4" aria-hidden />
            Clear list
          </button>
        </div>
      </div>
      <p className="text-caption text-[var(--color-fossil-gray)] mb-4">
        Imported papers you haven't analyzed yet. Analyzing one moves it into your library.
      </p>
      <ul className="reading-list-items">
        {shown.slice(0, limit).map((ref) => (
          <ReadingListItem key={ref.id} reference={ref} busy={busy} onAnalyze={onAnalyze} />
        ))}
      </ul>
      {shown.length > limit && (
        <button type="button" className="btn-ghost w-full justify-center mt-4" onClick={() => setLimit((n) => n + PAGE)}>
          Show {Math.min(PAGE, shown.length - limit)} more
        </button>
      )}
    </section>
  );
}

function ReadingListItem({
  reference: ref,
  busy,
  onAnalyze,
}: {
  reference: ImportedReference;
  busy: boolean;
  onAnalyze: (input: AnalysisRequest) => void;
}) {
  const input = analysisInputFor(ref);
  const authors = ref.authors.length > 3 ? `${ref.authors.slice(0, 3).join(", ")} et al.` : ref.authors.join(", ");
  const meta = [authors, ref.year, ref.venue].filter(Boolean).join(" · ");

  return (
    <li className="reading-list-item">
      <div className="reading-list-text">
        <p className="reading-list-title">
          {ref.url ? (
            <a href={ref.url} target="_blank" rel="noopener noreferrer">
              {ref.title}
              <ExternalLink className="ml-1 inline h-3 w-3 opacity-60" aria-label="(opens in a new tab)" />
            </a>
          ) : (
            ref.title
          )}
        </p>
        {meta && <p className="reading-list-meta">{meta}</p>}
      </div>
      <div className="reading-list-actions">
        {input ? (
          <button
            type="button"
            className="glass-button"
            disabled={busy}
            onClick={() => onAnalyze(input)}
            aria-label={`Analyze ${ref.title}`}
            title={`Analyze from ${sourceLabel(input)}`}
          >
            <Sparkles className="h-4 w-4" aria-hidden />
            Analyze
          </button>
        ) : (
          <button
            type="button"
            className="btn-ghost"
            onClick={() => navigateTo(`/search?q=${encodeURIComponent(ref.title)}`)}
            aria-label={`Find ${ref.title} by title`}
            title="This reference has no DOI or arXiv ID. Search for it by title."
          >
            <Search className="h-4 w-4" aria-hidden />
            Find
          </button>
        )}
        <button
          type="button"
          className="reading-list-remove"
          aria-label={`Remove ${ref.title} from the reading list`}
          onClick={() => void removeFromReadingList([ref.id])}
        >
          <X className="h-4 w-4" aria-hidden />
        </button>
      </div>
    </li>
  );
}
