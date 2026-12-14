import { useCallback, useEffect, useState } from "react";
import { CloudOff, Loader2, RefreshCw } from "lucide-react";
import { api } from "../../lib/api";
import { reportServiceOk, reportServiceProblem, useServiceProblem } from "../../lib/service-status";

const RECHECK_MS = 10_000;

const COPY = {
  database: {
    title: "DecoDoc is reconnecting to its database.",
    body: "Nothing you saved is lost. Analyses, search and your library will be back as soon as it reconnects.",
  },
  offline: {
    title: "DecoDoc's server isn't responding.",
    body: "Your saved papers and review cards on this device still work. We'll reconnect automatically.",
  },
} as const;

/** Shown under the header while the API or its database is unreachable. Clears itself on recovery. */
export function ServiceStatusBanner() {
  const problem = useServiceProblem();
  const [checking, setChecking] = useState(false);

  const recheck = useCallback(async () => {
    setChecking(true);
    const health = await api.health();
    setChecking(false);
    if (!health) reportServiceProblem("offline");
    else if (!health.database) reportServiceProblem("database");
    else reportServiceOk();
  }, []);

  useEffect(() => {
    if (!problem) return;
    const id = window.setInterval(() => {
      if (document.visibilityState === "visible") void recheck();
    }, RECHECK_MS);
    const onVisible = () => document.visibilityState === "visible" && void recheck();
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", onVisible);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", onVisible);
    };
  }, [problem, recheck]);

  if (!problem) return null;
  const copy = COPY[problem];

  return (
    <div className="service-banner" role="status" aria-live="polite">
      <div className="service-banner-inner">
        <CloudOff className="service-banner-icon" aria-hidden />
        <p className="service-banner-text">
          <strong>{copy.title}</strong> <span>{copy.body}</span>
        </p>
        <button type="button" className="service-banner-retry" onClick={() => void recheck()} disabled={checking}>
          {checking ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> : <RefreshCw className="h-3.5 w-3.5" aria-hidden />}
          {checking ? "Checking" : "Retry now"}
        </button>
      </div>
    </div>
  );
}
