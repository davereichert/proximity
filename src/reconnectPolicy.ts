// Pure timing decisions for the self-healing WebSocket (see connection.ts).
// Kept free of browser APIs so it can be unit-tested.

export const HEARTBEAT_INTERVAL_MS = 10_000;
export const PONG_TIMEOUT_MS = 5_000;
export const MAX_BACKOFF_MS = 10_000;
export const RELOAD_AFTER_MS = 120_000;
/** A connection attempt still not open after this long is abandoned and retried. */
export const CONNECT_TIMEOUT_MS = 10_000;

const BASE_BACKOFF_MS = 500;

/** Delay before reconnect attempt number `attempt` (0-based): 0.5s, 1s, 2s … capped at 10s. */
export function backoffDelay(attempt: number): number {
  const exponent = Math.min(Math.max(attempt, 0), 10);
  return Math.min(BASE_BACKOFF_MS * 2 ** exponent, MAX_BACKOFF_MS);
}

/** True when a ping was sent, nothing has arrived since, and the pong timeout has passed. */
export function isHeartbeatOverdue(
  pingSentAt: number | null,
  lastMessageAt: number,
  now: number,
  timeoutMs: number = PONG_TIMEOUT_MS,
): boolean {
  return pingSentAt !== null && lastMessageAt < pingSentAt && now - pingSentAt >= timeoutMs;
}

/** True once the socket has been down long enough that a (guarded) page reload is worth trying. */
export function shouldTryReload(
  disconnectedSince: number | null,
  now: number,
  afterMs: number = RELOAD_AFTER_MS,
): boolean {
  return disconnectedSince !== null && now - disconnectedSince >= afterMs;
}
