import { createApp } from "./app";
import { config, validateProductionConfig } from "./config";
import { closeDatabase, initDatabase, isDatabaseConnectionError } from "./init-db";
import { requeueTrackedJobs } from "./jobState";
import { startMaintenanceLoop, stopMaintenanceLoop } from "./maintenance";
import { startJobResumeLoop, stopJobResumeLoop } from "./runAnalysis";

async function main() {
  console.log("[DecoDoc Server] Starting");
  validateProductionConfig();
  const app = createApp();
  const server = app.listen(config.port, "0.0.0.0", () => {
    console.log(`[DecoDoc Server] Listening on http://localhost:${config.port}`);
  });

  let stopping = false;
  const shutdown = async (signal: string) => {
    if (stopping) return;
    stopping = true;
    console.log(`[DecoDoc Server] ${signal} received, shutting down.`);
    stopJobResumeLoop();
    stopMaintenanceLoop();
    try {
      await requeueTrackedJobs();
    } catch (error) {
      console.error("Could not requeue analysis jobs:", error);
    }
    server.close(async () => {
      await closeDatabase();
      process.exit(0);
    });
  };

  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGINT", () => void shutdown("SIGINT"));

  // The API stays up while the database is unreachable: requests get a clear 503 and the
  // connection is retried in the background, so starting Postgres later needs no restart.
  let delayMs = 2_000;
  while (!stopping) {
    try {
      await initDatabase();
      break;
    } catch (error) {
      if (!isDatabaseConnectionError(error)) throw error;
      console.warn(
        `[DecoDoc Server] Database unreachable at ${describeDatabaseUrl(config.databaseUrl)}. ` +
          `Retrying in ${Math.round(delayMs / 1000)}s. Run \`npm run dev\` (starts an embedded dev database) or \`docker compose up -d postgres\`.`
      );
      await new Promise((resolve) => setTimeout(resolve, delayMs).unref());
      delayMs = Math.min(delayMs * 2, 30_000);
    }
  }
  if (stopping) return;
  startMaintenanceLoop();
  startJobResumeLoop();
  console.log("[DecoDoc Server] Ready");
}

/** host:port/db only: never print credentials. */
function describeDatabaseUrl(url: string): string {
  try {
    const parsed = new URL(url);
    return `${parsed.hostname}:${parsed.port || "5432"}${parsed.pathname}`;
  } catch {
    return "the configured DATABASE_URL";
  }
}

main().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});
