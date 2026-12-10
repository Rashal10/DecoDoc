import { X } from "lucide-react";
import type { ComparisonRow } from "@decodoc/shared";

const METRICS: Array<{ key: keyof ComparisonRow; label: string }> = [
  { key: "novelty", label: "Novelty" },
  { key: "performance", label: "Performance" },
  { key: "efficiency", label: "Efficiency" },
  { key: "difficulty", label: "Difficulty" },
  { key: "impact", label: "Impact" },
  { key: "citationPotential", label: "Citation potential" },
];

type ComparePanelProps = {
  rows: ComparisonRow[];
  onClose: () => void;
};

export function ComparePanel({ rows, onClose }: ComparePanelProps) {
  return (
    <section className="surface-panel p-6 md:p-8" aria-labelledby="compare-heading">
      <div className="mb-5 flex items-start justify-between gap-4">
        <div>
          <h2 id="compare-heading" className="text-subheading font-semibold">
            Side-by-side comparison
          </h2>
          <p className="text-caption text-[var(--color-fossil-gray)]">Model estimates from 0 to 100, not measured scores.</p>
        </div>
        <button type="button" className="btn-ghost" onClick={onClose} aria-label="Close comparison">
          <X className="h-4 w-4" aria-hidden />
        </button>
      </div>
      <div className="overflow-x-auto">
        <table className="compare-table">
          <thead>
            <tr>
              <th scope="col">
                <span className="sr-only">Metric</span>
              </th>
              {rows.map((row) => (
                <th key={row.paperId} scope="col">
                  {row.title}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {METRICS.map((metric) => {
              const values = rows.map((row) => Number(row[metric.key]));
              const best = Math.max(...values);
              return (
                <tr key={metric.key}>
                  <th scope="row">{metric.label}</th>
                  {rows.map((row, idx) => (
                    <td key={row.paperId} className={values[idx] === best && rows.length > 1 ? "is-best" : undefined}>
                      <span className="compare-bar" style={{ width: `${Math.max(0, Math.min(100, values[idx] ?? 0))}%` }} aria-hidden />
                      <span className="compare-value">{values[idx]}</span>
                    </td>
                  ))}
                </tr>
              );
            })}
            <tr>
              <th scope="row">Summary</th>
              {rows.map((row) => (
                <td key={row.paperId} className="compare-summary">
                  {row.summary}
                </td>
              ))}
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  );
}
