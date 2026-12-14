import { useEffect, useRef, useState, type FormEvent } from "react";
import { AlertCircle, Loader2, MessageCircleQuestion, Send } from "lucide-react";
import type { Paper } from "@decodoc/shared";
import { api } from "../../lib/api";
import { ProseBlock } from "../analysis/AnalysisViews";

const MAX_QUESTION_CHARS = 500;

const SUGGESTIONS = [
  "What is the key idea, in one paragraph?",
  "What are the main limitations or threats to validity?",
  "What would I need to reproduce the main result?",
];

type Exchange = { question: string; answer: string };

export function AskPaperPanel({ paper }: { paper: Paper }) {
  const [question, setQuestion] = useState("");
  const [history, setHistory] = useState<Exchange[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const controller = useRef<AbortController | null>(null);

  useEffect(() => () => controller.current?.abort(), []);

  async function ask(text: string) {
    const trimmed = text.trim();
    if (trimmed.length < 3 || busy) return;
    controller.current?.abort();
    const current = new AbortController();
    controller.current = current;
    setBusy(true);
    setError("");
    try {
      const { answer } = await api.ask(paper.id, trimmed, current.signal);
      setHistory((h) => [{ question: trimmed, answer }, ...h]);
      setQuestion("");
    } catch (err) {
      if (current.signal.aborted) return;
      setError(err instanceof Error ? err.message : "Could not get an answer. Please try again.");
    } finally {
      if (controller.current === current) setBusy(false);
    }
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void ask(question);
  }

  return (
    <div className="space-y-6">
      <div>
        <h3 className="text-subheading font-semibold mb-1">Ask this paper</h3>
        <p className="text-caption text-[var(--color-fossil-gray)]">
          Answers come from the paper's text and DecoDoc's analysis. Check anything important against the paper itself.
        </p>
      </div>

      <form onSubmit={onSubmit} className="space-y-3">
        <label htmlFor="ask-question" className="sr-only">
          Your question
        </label>
        <div className="input-field items-start">
          <textarea
            id="ask-question"
            className="min-h-[88px] py-2"
            placeholder="e.g. Why does the method need positional encodings?"
            value={question}
            maxLength={MAX_QUESTION_CHARS}
            onChange={(e) => setQuestion(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                void ask(question);
              }
            }}
            aria-describedby={error ? "ask-error" : undefined}
          />
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-2" aria-label="Suggested questions">
            {SUGGESTIONS.map((suggestion) => (
              <button
                key={suggestion}
                type="button"
                className="library-chip"
                disabled={busy}
                onClick={() => void ask(suggestion)}
              >
                {suggestion}
              </button>
            ))}
          </div>
          <button type="submit" className="glass-button" disabled={busy || question.trim().length < 3}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Send className="h-4 w-4" aria-hidden />}
            {busy ? "Thinking…" : "Ask"}
          </button>
        </div>
        {error ? (
          <p id="ask-error" role="alert" className="flex items-start gap-1.5 text-caption text-[var(--color-danger)]">
            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
            {error}
          </p>
        ) : null}
      </form>

      {history.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-[var(--color-border)] p-8 text-center">
          <MessageCircleQuestion className="mb-3 h-8 w-8 text-[var(--color-fossil-gray)]" aria-hidden />
          <p className="text-caption text-[var(--color-fossil-gray)]">Your questions and answers will appear here.</p>
        </div>
      ) : (
        <ol className="space-y-4" aria-live="polite">
          {history.map((exchange, idx) => (
            <li key={history.length - idx} className="surface-card p-5 space-y-3">
              <p className="font-semibold text-body">{exchange.question}</p>
              <ProseBlock text={exchange.answer} />
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
