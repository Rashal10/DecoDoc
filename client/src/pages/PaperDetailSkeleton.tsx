/** Inline placeholder while a stored paper loads from a deep link. Opening a paper is not a new analysis. */
export function PaperDetailSkeleton() {
  return (
    <div
      className="mx-auto flex min-w-0 max-w-6xl flex-col gap-8 px-4 py-12 md:py-20"
      role="status"
      aria-live="polite"
      aria-busy="true"
    >
      <span className="sr-only">Loading paper…</span>
      <div className="related-skeleton paper-skeleton-bar" />
      <div className="surface-panel flex flex-col gap-4 p-6 md:p-8">
        <div className="related-skeleton paper-skeleton-title" />
        <div className="related-skeleton paper-skeleton-line" />
        <div className="stat-grid border-t border-[var(--color-border)] pt-6">
          {Array.from({ length: 5 }, (_, idx) => (
            <div key={idx} className="related-skeleton paper-skeleton-stat" />
          ))}
        </div>
      </div>
      <div className="related-skeleton" />
      <div className="related-skeleton paper-skeleton-panel" />
    </div>
  );
}
