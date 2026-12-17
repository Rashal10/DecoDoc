import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { BookOpen, Brain, Check, FileSearch, Link2, Loader2, Quote, Square } from "lucide-react";
import { DecoDocLogo } from "./decodoc-logo";
import { useReducedMotion } from "../../hooks/use-reduced-motion";
import type { BusyStage } from "../../lib/app-utils";

export type LoadingStage = BusyStage;

/** What the reader sees, mapped from the client's and the server's stages. */
export const PROGRESS_STEPS = [
  {
    id: "fetch",
    label: "Finding the paper",
    detail: "Looking up its title, authors and abstract.",
    icon: FileSearch,
    stages: ["extracting", "fetching", "queued"] as LoadingStage[],
  },
  {
    id: "read",
    label: "Reading the full text",
    detail: "Pulling the text from the PDF, page by page.",
    icon: BookOpen,
    stages: ["reading"] as LoadingStage[],
  },
  {
    id: "analyze",
    label: "Writing the analysis",
    detail: "Summary, scores, flashcards and open questions. This is the longest step.",
    icon: Brain,
    stages: ["analyzing"] as LoadingStage[],
  },
  {
    id: "ground",
    label: "Checking quotes against the paper",
    detail: "Every quoted passage is matched to the paper; any it can't find is dropped.",
    icon: Quote,
    stages: ["grounding"] as LoadingStage[],
  },
  {
    id: "finish",
    label: "Linking citations and saving",
    detail: "Connecting related papers and saving your results.",
    icon: Link2,
    stages: ["citations", "saving"] as LoadingStage[],
  },
] as const;

export function progressStepIndex(stage: LoadingStage): number {
  const idx = PROGRESS_STEPS.findIndex((s) => s.stages.includes(stage));
  return idx === -1 ? 0 : idx;
}

function useElapsedSeconds(key: number, running: boolean): number {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    setSeconds(0);
    if (!running) return;
    const started = Date.now();
    const id = window.setInterval(() => setSeconds(Math.floor((Date.now() - started) / 1000)), 1000);
    return () => window.clearInterval(id);
  }, [key, running]);
  return seconds;
}

function formatElapsed(seconds: number): string {
  if (seconds < 60) return `${seconds}s`;
  return `${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, "0")}s`;
}

export function AnalysisLoadingOverlay({
  visible,
  stage,
  onCancel,
}: {
  visible: boolean;
  stage: LoadingStage;
  onCancel: () => void;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const reduced = useReducedMotion();
  const activeStep = progressStepIndex(stage);
  const stepSeconds = useElapsedSeconds(activeStep, visible);
  const totalSeconds = useElapsedSeconds(visible ? 1 : 0, visible);
  const active = PROGRESS_STEPS[activeStep]!;

  useEffect(() => {
    if (!visible) return;
    const scrollbarWidth = window.innerWidth - document.documentElement.clientWidth;
    const prevOverflow = document.body.style.overflow;
    const prevPaddingRight = document.body.style.paddingRight;
    document.body.style.overflow = "hidden";
    if (scrollbarWidth > 0) {
      document.body.style.paddingRight = `${scrollbarWidth}px`;
    }
    return () => {
      document.body.style.overflow = prevOverflow;
      document.body.style.paddingRight = prevPaddingRight;
    };
  }, [visible]);

  useEffect(() => {
    if (!visible) return;
    const prev = document.activeElement as HTMLElement | null;
    dialogRef.current?.focus();

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onCancel();
        return;
      }
      if (e.key !== "Tab" || !dialogRef.current) return;
      const focusable = dialogRef.current.querySelectorAll<HTMLElement>(
        'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'
      );
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };

    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      prev?.focus();
    };
  }, [visible, onCancel]);

  return (
    <AnimatePresence>
      {visible && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: reduced ? 0 : 0.3 }}
          className="analysis-loading-overlay fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6"
          role="dialog"
          aria-modal="true"
          aria-label="Analyzing paper"
        >
          <motion.div
            ref={dialogRef}
            tabIndex={-1}
            initial={reduced ? false : { opacity: 0, y: 20, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={reduced ? undefined : { opacity: 0, y: 12, scale: 0.98 }}
            transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
            className="analysis-loading-card w-full max-w-[480px] outline-none"
          >
            <div className="p-7 sm:p-8">
              <div className="mb-8 flex items-center justify-between gap-4">
                <DecoDocLogo variant="mark" className="h-10" />
                <p className="shrink-0 text-caption font-semibold text-[var(--color-fossil-gray)]">
                  Analyzing
                </p>
              </div>

              <p className="analysis-progress-current" aria-live="polite">
                <span className="sr-only">Step {activeStep + 1} of {PROGRESS_STEPS.length}: </span>
                {active.detail}
              </p>

              <ol className="analysis-progress" aria-label="Analysis progress">
                {PROGRESS_STEPS.map((step, i) => {
                  const Icon = step.icon;
                  const state = i < activeStep ? "done" : i === activeStep ? "active" : "todo";
                  return (
                    <li key={step.id} className={`analysis-progress-step is-${state}`} aria-current={state === "active" ? "step" : undefined}>
                      <span className="analysis-progress-dot" aria-hidden>
                        {state === "done" ? (
                          <Check className="h-3.5 w-3.5" />
                        ) : state === "active" ? (
                          reduced ? <Icon className="h-3.5 w-3.5" /> : <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Icon className="h-3.5 w-3.5" />
                        )}
                      </span>
                      <span className="analysis-progress-label">{step.label}</span>
                      {state === "active" && <span className="analysis-progress-time">{formatElapsed(stepSeconds)}</span>}
                      {state === "done" && <span className="sr-only"> (done)</span>}
                    </li>
                  );
                })}
              </ol>

              <p className="analysis-progress-total">Elapsed {formatElapsed(totalSeconds)} · most papers take 30 to 90 seconds</p>

              <div className="mt-8 flex justify-center">
                <button
                  type="button"
                  className="btn-ghost inline-flex items-center gap-2 text-[var(--color-fossil-gray)] hover:text-[var(--color-carbon-ink)]"
                  onClick={onCancel}
                >
                  <Square className="h-3.5 w-3.5 fill-current" aria-hidden />
                  Stop analysis
                </button>
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
