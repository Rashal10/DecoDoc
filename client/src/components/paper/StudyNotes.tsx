import { useEffect, useRef, useState } from "react";
import { NotebookPen } from "lucide-react";
import { getNote, NOTES_UPDATED_EVENT, saveNote } from "../../lib/storage";

const MAX_NOTE_CHARS = 20_000;
const SAVE_DELAY_MS = 800;

type SaveState = "idle" | "saving" | "saved" | "error";

/** Private study notes for one paper. Saved as you type; synced to the account when signed in. */
export function StudyNotes({ paperId, isSignedIn }: { paperId: string; isSignedIn: boolean }) {
  const [note, setNote] = useState("");
  const [state, setState] = useState<SaveState>("idle");
  const dirty = useRef(false);
  const timer = useRef<number | undefined>(undefined);
  const latest = useRef("");

  useEffect(() => {
    let cancelled = false;
    const load = () => {
      if (dirty.current) return;
      void getNote(paperId).then((value) => {
        if (cancelled || dirty.current) return;
        latest.current = value;
        setNote(value);
      });
    };
    load();
    // The account's notes arrive after sign-in; show them unless the user is mid-edit.
    window.addEventListener(NOTES_UPDATED_EVENT, load);
    return () => {
      cancelled = true;
      window.removeEventListener(NOTES_UPDATED_EVENT, load);
    };
  }, [paperId]);

  useEffect(
    () => () => {
      // Save anything still pending when leaving the page.
      if (timer.current !== undefined) {
        window.clearTimeout(timer.current);
        void saveNote(paperId, latest.current).catch(() => undefined);
      }
    },
    [paperId]
  );

  const persist = async (value: string) => {
    timer.current = undefined;
    setState("saving");
    try {
      await saveNote(paperId, value);
      dirty.current = false;
      setState("saved");
    } catch {
      setState("error");
    }
  };

  const onChange = (value: string) => {
    dirty.current = true;
    latest.current = value;
    setNote(value);
    setState("idle");
    if (timer.current !== undefined) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void persist(value), SAVE_DELAY_MS);
  };

  const status =
    state === "saving"
      ? "Saving…"
      : state === "saved"
        ? isSignedIn
          ? "Saved to your account"
          : "Saved in this browser"
        : state === "error"
          ? "Couldn't save to your account. Kept in this browser."
          : "";

  return (
    <section className="surface-panel p-6 md:p-8" aria-labelledby="study-notes-heading">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <h2 id="study-notes-heading" className="flex items-center gap-2 text-subheading font-semibold">
          <NotebookPen className="h-5 w-5 text-[var(--color-signal-blue)]" aria-hidden />
          Study notes
        </h2>
        <span className="text-caption text-[var(--color-fossil-gray)]" role="status" aria-live="polite">
          {status}
        </span>
      </div>
      <label htmlFor="study-notes" className="sr-only">
        Your notes on this paper
      </label>
      <div className="input-field items-start">
        <textarea
          id="study-notes"
          className="min-h-[140px] py-2"
          placeholder="Your own takeaways, questions and ideas. Included in the Markdown export."
          value={note}
          maxLength={MAX_NOTE_CHARS}
          onChange={(e) => onChange(e.target.value)}
        />
      </div>
      {!isSignedIn ? (
        <p className="mt-2 text-caption text-[var(--color-fossil-gray)]">Sign in to keep your notes on every device.</p>
      ) : null}
    </section>
  );
}
