import { useRef, useState } from "react";
import { AlertCircle, BookMarked, CheckCircle2, Upload } from "lucide-react";
import type { Paper } from "@decodoc/shared";
import { downloadBibtex } from "../../lib/export";
import { addToReadingList } from "../../lib/reading-list";
import { ImportError, parseReferences } from "../../lib/reference-import";

const MAX_IMPORT_BYTES = 20 * 1024 * 1024;

type Status = { kind: "ok" | "error"; text: string } | null;

/** Import from Zotero (or any reference manager) and export the library as BibTeX. */
export function LibraryTransfer({ saved, recents, knownIds }: { saved: Paper[]; recents: Paper[]; knownIds: Set<string> }) {
  const input = useRef<HTMLInputElement>(null);
  const [status, setStatus] = useState<Status>(null);
  const [working, setWorking] = useState(false);
  // Bookmarks are the library; without any, export what was read recently.
  const exportable = saved.length ? saved : recents;

  const importFile = async (file: File) => {
    setWorking(true);
    setStatus(null);
    try {
      if (file.size > MAX_IMPORT_BYTES) throw new ImportError("That file is over 20 MB. Export a smaller collection.");
      const refs = parseReferences(await file.text(), file.name);
      if (!refs.length) throw new ImportError("No references with a title were found in that file.");
      const added = await addToReadingList(refs, knownIds);
      const skipped = refs.length - added;
      setStatus({
        kind: "ok",
        text:
          added === 0
            ? `All ${refs.length} references were already in your library or reading list.`
            : `Added ${added} paper${added === 1 ? "" : "s"} to your reading list${skipped ? ` (${skipped} already here)` : ""}.`,
      });
      if (added) document.getElementById("reading-list")?.scrollIntoView({ behavior: "smooth", block: "start" });
    } catch (error) {
      setStatus({
        kind: "error",
        text: error instanceof ImportError ? error.message : "That file couldn't be read. Try a BibTeX, RIS or CSL JSON export.",
      });
    } finally {
      setWorking(false);
      if (input.current) input.current.value = "";
    }
  };

  return (
    <div className="library-transfer">
      <div className="library-transfer-actions">
        <button type="button" className="btn-ghost" disabled={working} onClick={() => input.current?.click()}>
          <Upload className="h-4 w-4" aria-hidden />
          Import from Zotero
        </button>
        {exportable.length > 0 && (
          <button
            type="button"
            className="btn-ghost"
            onClick={() => downloadBibtex(exportable, saved.length ? "decodoc-library.bib" : "decodoc-recent.bib")}
            title={saved.length ? "Your bookmarked papers as a .bib file" : "Your recently viewed papers as a .bib file"}
          >
            <BookMarked className="h-4 w-4" aria-hidden />
            Export BibTeX
          </button>
        )}
        <input
          ref={input}
          type="file"
          accept=".bib,.bibtex,.ris,.json,application/x-bibtex,application/x-research-info-systems,application/json"
          className="sr-only"
          tabIndex={-1}
          aria-hidden
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) void importFile(file);
          }}
        />
      </div>
      <p className="library-transfer-help">
        In Zotero: right-click a collection › Export Collection… › BibTeX, RIS or CSL JSON. The file is read in your
        browser.
      </p>
      {status && (
        <p className={`library-transfer-status is-${status.kind}`} role={status.kind === "error" ? "alert" : "status"}>
          {status.kind === "error" ? <AlertCircle className="h-4 w-4 shrink-0" aria-hidden /> : <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden />}
          {status.text}
        </p>
      )}
    </div>
  );
}
