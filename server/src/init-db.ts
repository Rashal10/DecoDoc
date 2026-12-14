import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { config } from "./config";

const __dirname = dirname(fileURLToPath(import.meta.url));

let pool: pg.Pool | null = null;
let databaseReady = false;

export function isDatabaseReady(): boolean {
  return databaseReady;
}

/** Postgres / socket error codes that mean "the database is unreachable", not "the query was wrong". */
const CONNECTION_ERROR_CODES = new Set([
  "ECONNREFUSED",
  "ECONNRESET",
  "ENOTFOUND",
  "ETIMEDOUT",
  "EAI_AGAIN",
  "57P01", // admin_shutdown
  "57P02", // crash_shutdown
  "57P03", // cannot_connect_now
  "08000",
  "08001",
  "08003",
  "08006",
]);

export function isDatabaseConnectionError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const code = (error as { code?: unknown }).code;
  if (typeof code === "string" && CONNECTION_ERROR_CODES.has(code)) return true;
  // AggregateError from net.connect (IPv4 + IPv6 both refused) carries the codes on its members.
  const nested = (error as { errors?: unknown }).errors;
  if (Array.isArray(nested) && nested.some(isDatabaseConnectionError)) return true;
  const cause = (error as { cause?: unknown }).cause;
  if (cause && cause !== error && isDatabaseConnectionError(cause)) return true;
  const message = error instanceof Error ? error.message : "";
  return /Connection terminated|connection timeout|Client has encountered a connection error/i.test(message);
}

export function getPool(): pg.Pool {
  if (!pool) {
    pool = new pg.Pool({
      connectionString: config.databaseUrl,
      connectionTimeoutMillis: 60_000,
      idleTimeoutMillis: 30_000,
      max: 10,
    });
  }
  return pool;
}

export function getDb() {
  return drizzle(getPool());
}

export async function initDatabase(): Promise<void> {
  const migrationsFolder = resolve(__dirname, "../drizzle");
  console.log("[DecoDoc Server] Connecting to the database");
  const db = getDb();
  await migrate(db, { migrationsFolder });
  databaseReady = true;
  console.log("[DecoDoc Server] Database ready");
}

export async function closeDatabase(): Promise<void> {
  databaseReady = false;
  if (pool) {
    await pool.end();
    pool = null;
  }
}
