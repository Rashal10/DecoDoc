import type { Paper } from "@decodoc/shared";
import { detectDomain } from "@decodoc/shared";
import { cn } from "../../lib/utils";
import { CardSpotlight } from "../ui/aceternity/card-spotlight";

type PaperCardProps = {
  paper: Paper;
  onOpen: (paper: Paper) => void;
  /** When set, the card toggles selection (compare mode) instead of opening the paper. */
  selection?: { selected: boolean; disabled: boolean; onToggle: (paper: Paper) => void };
  /** The paper's collections, shown under the title. */
  tags?: string[];
};

export function PaperCard({ paper, onOpen, selection, tags }: PaperCardProps) {
  const domain = detectDomain(paper.title, paper.abstract);
  const activate = () => {
    if (!selection) return onOpen(paper);
    if (!selection.disabled || selection.selected) selection.onToggle(paper);
  };

  function handleKeyDown(e: React.KeyboardEvent) {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      activate();
    }
  }

  return (
    <CardSpotlight
      className={cn("cursor-pointer", selection?.selected && "paper-card-selected", selection?.disabled && !selection.selected && "opacity-60")}
      role={selection ? "checkbox" : "button"}
      aria-checked={selection ? selection.selected : undefined}
      aria-disabled={selection ? selection.disabled && !selection.selected : undefined}
      tabIndex={0}
      onClick={activate}
      onKeyDown={handleKeyDown}
      aria-label={selection ? `Select for comparison: ${paper.title}` : `Open paper: ${paper.title}`}
    >
      <h3 className="text-body-lg font-semibold mb-2 line-clamp-2 [overflow-wrap:anywhere]">{paper.title}</h3>
      <p className="text-caption text-[var(--color-fossil-gray)] mb-3 line-clamp-2">
        {paper.authors.join(", ")}
      </p>
      {tags && tags.length > 0 && (
        <p className="paper-card-tags">
          <span className="sr-only">Collections: </span>
          {tags.map((tag) => (
            <span key={tag} className="paper-card-tag">
              {tag}
            </span>
          ))}
        </p>
      )}
      <div className="flex items-center justify-between text-nano text-[var(--color-fossil-gray)]">
        <span className="badge text-[10px] py-0.5 px-2 uppercase tracking-wider">{domain}</span>
        <span>{paper.year ?? paper.venue ?? ""}</span>
      </div>
    </CardSpotlight>
  );
}
