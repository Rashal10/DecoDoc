import { useEffect, useId, useRef, useState } from "react";
import { BookMarked, Braces, Check, ChevronDown, ClipboardCopy, Download, FileText, Layers } from "lucide-react";
import type { AnalyzeResponse } from "@decodoc/shared";
import {
  analysisToMarkdown,
  downloadAnalysisJson,
  downloadAnalysisMarkdown,
  downloadAnkiDeck,
  downloadBibtex,
  paperToBibtex,
} from "../../lib/export";
import { getNote } from "../../lib/storage";
import { slugify } from "../../lib/app-utils";

type Item = {
  id: string;
  label: string;
  hint: string;
  icon: typeof Download;
  run: () => Promise<void> | void;
  /** Shown instead of the label for a moment after a clipboard copy. */
  copies?: boolean;
};

/** One menu for every way out of DecoDoc: Markdown (and Notion), Anki, BibTeX and JSON. */
export function ExportMenu({ result }: { result: AnalyzeResponse }) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuId = useId();
  const note = () => getNote(result.paper.id).catch(() => "");
  const cardCount = result.analysis.flashcards.length;

  const copy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(id);
      window.setTimeout(() => setCopied(null), 1800);
    } catch {
      // Clipboard blocked: the download options still work.
    }
  };

  const items: Item[] = [
    {
      id: "notion",
      label: "Copy for Notion or Obsidian",
      hint: "Markdown on your clipboard, paste into a page",
      icon: ClipboardCopy,
      copies: true,
      run: async () => copy("notion", analysisToMarkdown(result, await note())),
    },
    {
      id: "markdown",
      label: "Markdown file",
      hint: "The whole analysis, with your notes",
      icon: FileText,
      run: async () => downloadAnalysisMarkdown(result, await note()),
    },
    {
      id: "anki",
      label: "Anki deck",
      hint: `${cardCount} flashcard${cardCount === 1 ? "" : "s"} · File › Import in Anki`,
      icon: Layers,
      run: () => downloadAnkiDeck(result),
    },
    {
      id: "bibtex",
      label: "Copy BibTeX",
      hint: "Citation for LaTeX, Zotero or Overleaf",
      icon: BookMarked,
      copies: true,
      run: () => copy("bibtex", paperToBibtex(result.paper)),
    },
    {
      id: "bib-file",
      label: "BibTeX file",
      hint: ".bib download",
      icon: Download,
      run: () => downloadBibtex([result.paper], `${slugify(result.paper.title)}.bib`),
    },
    {
      id: "json",
      label: "JSON",
      hint: "Raw data, for scripts",
      icon: Braces,
      run: () => downloadAnalysisJson(result),
    },
  ];

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        buttonRef.current?.focus();
      }
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    // Move focus into the menu so keyboard users land on the first option.
    rootRef.current?.querySelector<HTMLButtonElement>("[role=menuitem]")?.focus();
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const onMenuKey = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const options = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("[role=menuitem]"));
    const index = options.indexOf(document.activeElement as HTMLButtonElement);
    const next =
      event.key === "Home" ? 0
      : event.key === "End" ? options.length - 1
      : event.key === "ArrowDown" ? (index + 1) % options.length
      : (index - 1 + options.length) % options.length;
    options[next]?.focus();
  };

  return (
    <div className="export-menu" ref={rootRef}>
      <button
        ref={buttonRef}
        type="button"
        className="paper-toolbar-btn"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => setOpen((value) => !value)}
      >
        <Download className="h-4 w-4" aria-hidden />
        <span>Export</span>
        <ChevronDown className={`h-3.5 w-3.5 transition-transform ${open ? "rotate-180" : ""}`} aria-hidden />
      </button>
      {open && (
        <div id={menuId} role="menu" aria-label="Export this paper" className="export-menu-list" onKeyDown={onMenuKey}>
          {items.map((item) => {
            const Icon = copied === item.id ? Check : item.icon;
            return (
              <button
                key={item.id}
                type="button"
                role="menuitem"
                className="export-menu-item"
                onClick={async () => {
                  await item.run();
                  if (!item.copies) setOpen(false);
                }}
              >
                <Icon className="export-menu-icon" aria-hidden />
                <span className="export-menu-text">
                  <span className="export-menu-label">{copied === item.id ? "Copied" : item.label}</span>
                  <span className="export-menu-hint">{item.hint}</span>
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
