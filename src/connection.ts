// Self-healing WebSocket used by every page.
//
// Why: an iPad that sleeps stops answering the server's keep-alive pings, the
// server drops the socket, and a one-shot socket stays dead after wake-up, so
// taps are silently thrown away. This connection:
//   - reconnects after any drop, with backoff (0.5s doubling, capped at 10s), forever;
//   - reconnects at once when the device wakes / the tab becomes visible / goes online;
//   - sends a heartbeat ping while visible and replaces sockets that stop answering
//     (half-open sockets after sleep often never fire `close`);
//   - as a last resort, reloads the page once after 2 minutes down, but only when
//     the server answers again (a blind reload could strand Safari on an error page).

import {
  CONNECT_TIMEOUT_MS,
  HEARTBEAT_INTERVAL_MS,
  PONG_TIMEOUT_MS,
  RELOAD_AFTER_MS,
  backoffDelay,
  isHeartbeatOverdue,
  shouldTryReload,
} from "./reconnectPolicy";

export interface ConnectionEnvironment {
  addEventListener(type: "visibilitychange" | "pageshow" | "focus" | "online", fn: () => void): void;
  isVisible(): boolean;
  reload(): void;
  isServerReachable(): Promise<boolean>;
}

export interface ConnectionTiming {
  heartbeatMs: number;
  pongTimeoutMs: number;
  backoff(attempt: number): number;
  reloadAfterMs: number;
  connectTimeoutMs: number;
}

export interface Connection {
  /** Sends only when the socket is open; returns whether it was sent. */
  send(msg: object): boolean;
  isOpen(): boolean;
  /** Stops all timers and closes the socket for good. */
  dispose(): void;
}

export interface ConnectionOptions {
  url: string;
  onOpen(): void;
  onClose(): void;
  onMessage(data: unknown): void;
  environment?: ConnectionEnvironment;
  timing?: Partial<ConnectionTiming>;
}

const PING = JSON.stringify({ type: "ping" });
const WAKE_EVENTS = ["visibilitychange", "pageshow", "focus", "online"] as const;

function browserEnvironment(): ConnectionEnvironment {
  return {
    addEventListener: (type, fn) =>
      (type === "visibilitychange" ? document : window).addEventListener(type, fn),
    isVisible: () => document.visibilityState === "visible",
    reload: () => location.reload(),
    // Probe the current page: nginx lets each device load its own page, while
    // other paths (e.g. "/" for the display kiosk) may be denied.
    isServerReachable: async () => {
      try {
        return (await fetch(location.href, { cache: "no-store" })).ok;
      } catch {
        return false;
      }
    },
  };
}

export function createConnection(opts: ConnectionOptions): Connection {
  const env = opts.environment ?? browserEnvironment();
  const timing: ConnectionTiming = {
    heartbeatMs: HEARTBEAT_INTERVAL_MS,
    pongTimeoutMs: PONG_TIMEOUT_MS,
    backoff: backoffDelay,
    reloadAfterMs: RELOAD_AFTER_MS,
    connectTimeoutMs: CONNECT_TIMEOUT_MS,
    ...opts.timing,
  };

  let socket: WebSocket | null = null;
  let socketWasOpen = false;
  let attempt = 0;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let connectTimer: ReturnType<typeof setTimeout> | null = null;
  let disconnectedSince: number | null = null;
  let pingSentAt: number | null = null;
  let lastPingAt = 0;
  let lastMessageAt = 0;
  let disposed = false;
  let reloading = false;

  const isActive = (ws: WebSocket | null) =>
    ws !== null && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING);

  function clearReconnectTimer() {
    if (reconnectTimer !== null) clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }

  function clearConnectTimer() {
    if (connectTimer !== null) clearTimeout(connectTimer);
    connectTimer = null;
  }

  function sendPing() {
    if (socket?.readyState !== WebSocket.OPEN) return;
    socket.send(PING);
    pingSentAt = lastPingAt = Date.now();
  }

  function connect() {
    clearReconnectTimer();
    if (disposed || reloading || isActive(socket)) return;

    const ws = new WebSocket(opts.url);
    socket = ws;
    socketWasOpen = false;

    // An attempt can hang in CONNECTING (e.g. Wi-Fi half up after wake): give up and retry.
    clearConnectTimer();
    connectTimer = setTimeout(() => {
      connectTimer = null;
      if (socket === ws && ws.readyState === WebSocket.CONNECTING) {
        handleDown();
        ws.close();
      }
    }, timing.connectTimeoutMs);

    ws.addEventListener("open", () => {
      if (socket !== ws) return;
      clearConnectTimer();
      socketWasOpen = true;
      attempt = 0;
      disconnectedSince = null;
      pingSentAt = null;
      lastMessageAt = Date.now();
      opts.onOpen();
    });
    ws.addEventListener("message", (event) => {
      if (socket !== ws) return;
      lastMessageAt = Date.now();
      pingSentAt = null;
      let data: unknown;
      try {
        data = JSON.parse(String(event.data));
      } catch {
        return; // ignore malformed messages
      }
      if ((data as { type?: unknown } | null)?.type === "pong") return;
      opts.onMessage(data);
    });
    // `error` is always followed by `close`, so only `close` is handled.
    ws.addEventListener("close", () => {
      if (socket === ws) handleDown();
    });
  }

  /** The current socket is gone: notify, then schedule the next attempt. */
  function handleDown() {
    const wasOpen = socketWasOpen;
    socket = null;
    socketWasOpen = false;
    pingSentAt = null;
    disconnectedSince ??= Date.now();
    if (wasOpen) opts.onClose();
    scheduleReconnect();
  }

  /** Abandon a socket that looks open but stopped answering. */
  function replaceDeadSocket() {
    const dead = socket;
    handleDown();
    dead?.close();
  }

  function scheduleReconnect() {
    if (disposed || reconnectTimer !== null) return;
    reconnectTimer = setTimeout(async () => {
      reconnectTimer = null;
      if (await reloadIfLongDown()) return;
      connect();
    }, timing.backoff(attempt++));
  }

  async function reloadIfLongDown(): Promise<boolean> {
    if (reloading || !shouldTryReload(disconnectedSince, Date.now(), timing.reloadAfterMs)) return false;
    if (!(await env.isServerReachable()) || disposed || isActive(socket)) return false;
    reloading = true;
    env.reload();
    return true;
  }

  function onWake() {
    if (disposed || !env.isVisible()) return;
    if (socket?.readyState === WebSocket.OPEN) {
      if (pingSentAt === null) sendPing(); // catch a half-open socket right after wake
      return;
    }
    if (isActive(socket)) return; // still connecting
    attempt = 0;
    connect();
  }

  function tick() {
    if (socket?.readyState !== WebSocket.OPEN) return;
    const now = Date.now();
    if (isHeartbeatOverdue(pingSentAt, lastMessageAt, now, timing.pongTimeoutMs)) {
      replaceDeadSocket();
      return;
    }
    if (env.isVisible() && pingSentAt === null && now - lastPingAt >= timing.heartbeatMs) sendPing();
  }

  for (const type of WAKE_EVENTS) env.addEventListener(type, onWake);
  const tickMs = Math.max(10, Math.min(1000, timing.heartbeatMs / 2, timing.pongTimeoutMs / 3));
  const ticker = setInterval(tick, tickMs);
  connect();

  return {
    send(msg) {
      if (socket?.readyState !== WebSocket.OPEN) return false;
      socket.send(JSON.stringify(msg));
      return true;
    },
    isOpen: () => socket?.readyState === WebSocket.OPEN,
    dispose() {
      disposed = true;
      clearReconnectTimer();
      clearConnectTimer();
      clearInterval(ticker);
      const ws = socket;
      socket = null;
      ws?.close();
    },
  };
}
