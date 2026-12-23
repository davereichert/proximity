// The HTTP + WebSocket server. index.ts is a thin entry point around this so
// tests can start the server on a random port without the HTML imports.

import type { Server, ServerWebSocket } from "bun";

export type SupportStatus = "open" | "closed";

export const STATUS_TOPIC = "status";
export const TICKETS_TOPIC = "tickets";

export interface AppOptions {
  port: number;
  hostname?: string;
  /** HTML imports keyed by path; `{}` in tests. */
  pages: Record<string, unknown>;
  /** Extra routes, e.g. the ticket API. */
  apiRoutes?: Record<string, unknown>;
  development: boolean;
}

export interface App {
  server: Server<undefined>;
  publishTicketsChanged(): void;
  stop(): Promise<void>;
}

const statusMessage = (status: SupportStatus) => JSON.stringify({ type: "status", status });
const PONG = JSON.stringify({ type: "pong" });
const TICKETS_CHANGED = JSON.stringify({ type: "tickets-changed" });

export function startServer(opts: AppOptions): App {
  let currentStatus: SupportStatus = "closed";

  const server = Bun.serve({
    hostname: opts.hostname ?? "0.0.0.0",
    port: opts.port,
    routes: { ...opts.pages, ...(opts.apiRoutes ?? {}) } as any,
    fetch(req, server) {
      const url = new URL(req.url);
      if (url.pathname === "/ws") {
        if (server.upgrade(req)) return;
        return new Response("Upgrade failed", { status: 400 });
      }
      return new Response("Not found", { status: 404 });
    },
    websocket: {
      open(ws: ServerWebSocket<undefined>) {
        ws.subscribe(STATUS_TOPIC);
        ws.send(statusMessage(currentStatus));
      },
      message(ws: ServerWebSocket<undefined>, message) {
        let data: any;
        try {
          data = JSON.parse(String(message));
        } catch {
          return; // ignore malformed messages
        }
        if (typeof data !== "object" || data === null) return;

        if (data.type === "set" && (data.status === "open" || data.status === "closed")) {
          currentStatus = data.status;
          server.publish(STATUS_TOPIC, statusMessage(currentStatus));
        } else if (data.type === "ping") {
          ws.send(PONG);
        } else if (data.type === "subscribe" && data.topic === TICKETS_TOPIC) {
          ws.subscribe(TICKETS_TOPIC);
        }
      },
      close(ws: ServerWebSocket<undefined>) {
        ws.unsubscribe(STATUS_TOPIC);
        ws.unsubscribe(TICKETS_TOPIC);
      },
    },
    development: opts.development,
  });

  return {
    server,
    publishTicketsChanged() {
      server.publish(TICKETS_TOPIC, TICKETS_CHANGED);
    },
    async stop() {
      await server.stop(true);
    },
  };
}
