// Embedded Postgres for local development: PGlite (Postgres compiled to WASM) with pgvector,
// served over the normal Postgres wire protocol so the server's `pg` pool connects unchanged.
// No Docker needed. Data persists in server/data/pglite (gitignored).
//
// Used by scripts/dev.mjs when nothing is listening on the DATABASE_URL port.
// Run it on its own with: node scripts/dev-db.mjs

import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const EMBEDDED_DATA_DIR = resolve(root, "server", "data", "pglite");

/**
 * Starts the embedded database on 127.0.0.1:<port>.
 * Any user name, password and database name in DATABASE_URL are accepted (PGlite has one database).
 */
export async function startEmbeddedDatabase({ port = 5432, dataDir = EMBEDDED_DATA_DIR, log = console.log } = {}) {
  const [{ PGlite }, { vector }, { PGLiteSocketServer }] = await Promise.all([
    import("@electric-sql/pglite"),
    import("@electric-sql/pglite-pgvector"),
    import("@electric-sql/pglite-socket"),
  ]);

  if (!dataDir.startsWith("memory://")) mkdirSync(dataDir, { recursive: true });
  const db = await PGlite.create({ dataDir, extensions: { vector } });
  // PGlite is single-connection; the socket server multiplexes the pool's connections onto it.
  const server = new PGLiteSocketServer({ db, port, host: "127.0.0.1", maxConnections: 10 });
  await server.start();
  log(`[dev-db] Embedded Postgres (PGlite + pgvector) on 127.0.0.1:${port}, data in ${dataDir}`);

  let stopped = false;
  return {
    port,
    async stop() {
      if (stopped) return;
      stopped = true;
      await server.stop().catch(() => undefined);
      // Closing flushes PGlite's files; a hard kill can leave the data directory inconsistent.
      await db.close().catch(() => undefined);
      log("[dev-db] Embedded Postgres stopped");
    },
  };
}

// Standalone: node scripts/dev-db.mjs [--port 5432]
if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const portArg = process.argv.indexOf("--port");
  const port = portArg > -1 ? Number(process.argv[portArg + 1]) : 5432;
  const instance = await startEmbeddedDatabase({ port });
  const shutdown = async () => {
    await instance.stop();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}
