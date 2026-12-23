// Database connection setup. The client is created lazily so the status sign
// starts and keeps working even when Postgres is down or not configured.

import { SQL } from "bun";

const DEFAULT_TIMEZONE = "Europe/Zurich";
const CONNECTION_CODES = new Set(["ECONNREFUSED", "ENOTFOUND", "ETIMEDOUT", "ECONNRESET", "EHOSTUNREACH"]);

export function createSqlGetter(url: string | undefined): () => SQL | null {
  let client: SQL | null = null;
  let warned = false;
  return () => {
    if (!url) {
      if (!warned) {
        console.error("DATABASE_URL is not set — ticket API will answer 503 until it is configured.");
        warned = true;
      }
      return null;
    }
    client ??= new SQL(url, { connectionTimeout: 5 });
    return client;
  };
}

/** True for errors that mean "the database could not be reached", as opposed to a bad query. */
export function isConnectionError(err: unknown): boolean {
  if (typeof err !== "object" || err === null) return false;
  const code = (err as { code?: unknown }).code;
  if (typeof code !== "string") return false;
  return (
    code.startsWith("ERR_POSTGRES_CONNECTION") ||
    code === "ERR_POSTGRES_IDLE_TIMEOUT" ||
    code === "ERR_POSTGRES_LIFETIME_TIMEOUT" ||
    code.startsWith("ERR_POSTGRES_AUTHENTICATION") ||
    CONNECTION_CODES.has(code)
  );
}

export function resolveTimezone(raw: string | undefined): string {
  if (!raw) return DEFAULT_TIMEZONE;
  if (Intl.supportedValuesOf("timeZone").includes(raw) || raw === "UTC") return raw;
  console.error(`APP_TIMEZONE "${raw}" is not a known time zone — using ${DEFAULT_TIMEZONE}.`);
  return DEFAULT_TIMEZONE;
}
