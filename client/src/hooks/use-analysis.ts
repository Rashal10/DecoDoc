import { useCallback, useEffect, useRef, useState } from "react";
import type { AnalysisStage, AnalyzeResponse } from "@decodoc/shared";
import {
  api,
  ANALYSIS_CANCELLED,
  ANALYZE_TIMEOUT_MS,
  ApiError,
  beginAnalysisSession,
  cancelActiveAnalysis,
  clearPendingAnalysis,
  endAnalysisSession,
  loadPendingAnalysis,
  PDF_UPLOAD_TIMEOUT_MS,
  savePendingAnalysis,
} from "../lib/api";
import {
  extractRequestedArxivId,
  friendlyError,
  waitFrame,
  type BusyStage,
  type InputMode,
} from "../lib/app-utils";
import { navigatePage, navigatePaper, replacePaperPath } from "../lib/routes";

function verifyAnalyzeResponse(mode: InputMode, value: string, response: AnalyzeResponse): void {
  if (mode !== "arxiv") return;
  const requested = extractRequestedArxivId(value);
  const resolved = response.paper.arxivId ? extractRequestedArxivId(response.paper.arxivId) : null;
  if (requested && resolved && requested !== resolved) {
    throw new Error(
      `Server returned a different paper (${response.paper.title}) than requested (arXiv:${requested}). Please retry.`
    );
  }
}

type Options = {
  isSignedIn: boolean;
  onResult: (response: AnalyzeResponse) => Promise<void>;
  onUsageChange: () => Promise<void>;
  onLoginRequired: () => void;
};

/** Form state, the analysis request lifecycle, and loading saved papers by id. */
export function useAnalysis({ isSignedIn, onResult, onUsageChange, onLoginRequired }: Options) {
  const [mode, setMode] = useState<InputMode>("arxiv");
  const [value, setValue] = useState("1706.03762");
  const [pdf, setPdf] = useState<File | null>(null);
  const [abstractTitle, setAbstractTitle] = useState("");
  // `busy` is a new analysis (full-screen overlay); `loadingPaperId` is opening a stored one (inline skeleton).
  const [busy, setBusy] = useState(false);
  const [loadingPaperId, setLoadingPaperId] = useState<string | null>(null);
  const [stage, setStage] = useState<BusyStage>("idle");
  const [error, setError] = useState("");
  const [result, setResult] = useState<AnalyzeResponse | null>(null);
  const requestSeq = useRef(0);
  const pendingRetryRef = useRef(false);

  // Keep the latest callbacks without re-running effects.
  const callbacks = useRef({ onResult, onUsageChange, onLoginRequired });
  callbacks.current = { onResult, onUsageChange, onLoginRequired };

  const finish = useCallback(async (response: AnalyzeResponse) => {
    setResult(response);
    navigatePaper(response.paper.id);
    await callbacks.current.onResult(response);
  }, []);

  const runAnalysis = useCallback(
    async (analyzeMode: InputMode, analyzeValue: string, analyzeTitle?: string, analyzePdf?: File | null) => {
      const seq = ++requestSeq.current;
      setBusy(true);
      setLoadingPaperId(null);
      setError("");
      const timeout = analyzeMode === "pdf" ? PDF_UPLOAD_TIMEOUT_MS : ANALYZE_TIMEOUT_MS;
      // Server-reported progress; ignored once a newer request has started.
      const onStage = (next: AnalysisStage) => {
        if (seq === requestSeq.current) setStage(next);
      };
      const signal = beginAnalysisSession(timeout);
      try {
        let response: AnalyzeResponse;
        if (analyzeMode === "pdf" && analyzePdf) {
          setStage("extracting");
          let text = "";
          try {
            // pdf.js is large; it is fetched only when someone uploads a PDF.
            const { extractPdfText } = await import("../lib/pdf");
            text = await extractPdfText(analyzePdf, signal);
          } catch (err) {
            if (signal.aborted || (err instanceof Error && err.message === ANALYSIS_CANCELLED)) throw err;
            console.warn("Browser PDF text extraction failed. The server will read the file.", err);
          }
          if (seq !== requestSeq.current) return;
          setStage("fetching");
          response = await api.uploadPdf(analyzePdf, text, { onStage });
        } else {
          setStage("fetching");
          await waitFrame();
          if (seq !== requestSeq.current) return;
          response = await api.analyze(
            analyzeMode,
            analyzeValue,
            analyzeMode === "abstract" ? analyzeTitle || undefined : undefined,
            { onStage }
          );
        }
        if (seq !== requestSeq.current) return;
        verifyAnalyzeResponse(analyzeMode, analyzeValue, response);
        setStage("saving");
        await finish(response);
        await callbacks.current.onUsageChange();
      } catch (err) {
        if (seq !== requestSeq.current) return;
        if (err instanceof Error && err.message === ANALYSIS_CANCELLED) return;
        if (err instanceof ApiError && err.code === "LOGIN_REQUIRED") {
          savePendingAnalysis({ mode: analyzeMode, value: analyzeValue, abstractTitle: analyzeTitle });
          pendingRetryRef.current = true;
          setError(friendlyError(err.message));
          callbacks.current.onLoginRequired();
          return;
        }
        setError(err instanceof Error ? friendlyError(err.message) : "Analysis failed");
      } finally {
        endAnalysisSession();
        if (seq === requestSeq.current) {
          setBusy(false);
          setStage("idle");
        }
      }
    },
    [finish]
  );

  /** Loads a stored analysis for a deep link, back/forward, or a library click. */
  const openPaper = useCallback(async (id: string) => {
    const seq = ++requestSeq.current;
    setLoadingPaperId(id);
    setError("");
    beginAnalysisSession(ANALYZE_TIMEOUT_MS);
    try {
      const res = await api.paper(id);
      if (seq !== requestSeq.current) return;
      if (!res.analysis) {
        setError("Analysis not found for this paper.");
        setResult(null);
        navigatePage("home");
        return;
      }
      const response: AnalyzeResponse = { paper: res.paper, analysis: res.analysis };
      setResult(response);
      // "/paper/1706.03762" resolves to "arxiv:1706.03762"; keep the URL on the canonical id.
      if (res.paper.id !== id) replacePaperPath(res.paper.id);
      await callbacks.current.onResult(response);
    } catch (err) {
      if (seq !== requestSeq.current) return;
      if (err instanceof Error && err.message === ANALYSIS_CANCELLED) return;
      setError(err instanceof Error ? friendlyError(err.message) : "Failed to load paper details");
      setResult(null);
      navigatePage("home");
    } finally {
      endAnalysisSession();
      if (seq === requestSeq.current) setLoadingPaperId(null);
    }
  }, []);

  const stop = useCallback(() => {
    ++requestSeq.current;
    cancelActiveAnalysis();
    endAnalysisSession();
    setBusy(false);
    setLoadingPaperId(null);
    setStage("idle");
  }, []);

  // After signing in from the "login required" prompt, resume the analysis that triggered it.
  useEffect(() => {
    if (!isSignedIn || !pendingRetryRef.current) return;
    pendingRetryRef.current = false;
    const pending = loadPendingAnalysis();
    if (!pending) return;
    clearPendingAnalysis();
    const pendingMode = pending.mode as InputMode;
    setMode(pendingMode);
    setValue(pending.value);
    if (pending.abstractTitle) setAbstractTitle(pending.abstractTitle);
    void callbacks.current.onUsageChange();
    void runAnalysis(pendingMode, pending.value, pending.abstractTitle);
  }, [isSignedIn, runAnalysis]);

  const analyze = useCallback(
    () => runAnalysis(mode, value, abstractTitle, pdf),
    [runAnalysis, mode, value, abstractTitle, pdf]
  );

  /**
   * Analyzes from outside the home form (a sample's "Analyze it yourself", a reading-list item). The
   * form is filled in too, so a failure shows on the home page with the input ready to retry.
   */
  const analyzeInput = useCallback(
    (input: { mode: "arxiv" | "doi" | "abstract"; value: string; title?: string }) => {
      setMode(input.mode);
      setValue(input.value);
      if (input.mode === "abstract") setAbstractTitle(input.title ?? "");
      return runAnalysis(input.mode, input.value, input.title);
    },
    [runAnalysis]
  );

  return {
    form: { mode, setMode, value, setValue, pdf, setPdf, abstractTitle, setAbstractTitle },
    busy,
    loadingPaperId,
    stage,
    error,
    result,
    analyze,
    analyzeInput,
    openPaper,
    stop,
  };
}
