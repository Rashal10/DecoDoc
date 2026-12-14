import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { connect } from "node:net";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { startEmbeddedDatabase } from "./dev-db.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_DATABASE_URL = "postgresql://decodoc:decodoc@localhost:5432/decodoc";

/** DATABASE_URL from the environment, else from the root .env (the same place the server reads). */
function databaseUrl() {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  const envPath = resolve(root, ".env");
  if (existsSync(envPath)) {
    const line = readFileSync(envPath, "utf8")
      .split(/\r?\n/)
      .find((l) => /^\s*DATABASE_URL\s*=/.test(l));
    if (line) return line.slice(line.indexOf("=") + 1).trim().replace(/^["']|["']$/g, "");
  }
  return DEFAULT_DATABASE_URL;
}

function isPortOpen(host, port) {
  return new Promise((done) => {
    const socket = connect({ host, port });
    const finish = (open) => {
      socket.destroy();
      done(open);
    };
    socket.setTimeout(800, () => finish(false));
    socket.once("connect", () => finish(true));
    socket.once("error", () => finish(false));
  });
}

/**
 * Starts the embedded dev database when DATABASE_URL points at this machine and nothing is listening
 * there. A running Postgres (Docker or native) always wins. Opt out with DECODOC_EMBEDDED_DB=0.
 */
async function maybeStartDatabase() {
  if (process.env.DECODOC_EMBEDDED_DB === "0") return null;
  let url;
  try {
    url = new URL(databaseUrl());
  } catch {
    return null;
  }
  if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(url.hostname)) return null;
  const port = Number(url.port || 5432);
  if (await isPortOpen("127.0.0.1", port)) {
    console.log(`[dev] Postgres already running on port ${port}; using it.`);
    return null;
  }
  console.log(`[dev] No Postgres on port ${port}. Starting the embedded dev database (no Docker needed).`);
  return startEmbeddedDatabase({ port });
}

const database = await maybeStartDatabase().catch((error) => {
  console.error("[dev] Could not start the embedded dev database:", error);
  console.error("[dev] The API will keep retrying. Start Postgres with `docker compose up -d postgres`.");
  return null;
});

// --api-only: the database and the API, for when the client already runs elsewhere.
const apiOnly = process.argv.includes("--api-only");
const commands = [
  ["server", ["run", "dev", "-w", "server"]],
  ...(apiOnly ? [] : [["client", ["run", "dev", "-w", "client"]]]),
];

const children = commands.map(([name, args]) => {
  const child = spawn("npm", args, {
    stdio: ["ignore", "inherit", "inherit"],
    shell: process.platform === "win32",
  });
  child.on("exit", (code) => {
    if (code) {
      console.error(`${name} exited with code ${code}`);
      process.exitCode = code;
    }
  });
  return child;
});

let shuttingDown = false;
async function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const child of children) child.kill("SIGTERM");
  // Give the API a moment to release its connections before the database closes.
  await new Promise((r) => setTimeout(r, 500));
  await database?.stop();
  process.exit(process.exitCode ?? 0);
}

process.on("SIGINT", () => void shutdown());
process.on("SIGTERM", () => void shutdown());
