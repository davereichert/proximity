// Test helper: start the real server with the ticket API wired to a given SQL getter.

import type { SQL } from "bun";
import { startServer, type App } from "../../src/server/app";
import { createTicketRoutes } from "../../src/server/ticketRoutes";

export interface TicketTestApp {
  app: App;
  base: string;
  port: number;
}

export function startTicketApp(getSql: () => SQL | null, timezone = "Europe/Zurich"): TicketTestApp {
  let app: App | undefined;
  const apiRoutes = createTicketRoutes({
    getSql,
    timezone,
    onChange: () => app?.publishTicketsChanged(),
  });
  app = startServer({ port: 0, pages: {}, apiRoutes, development: false });
  const port = app.server.port!;
  return { app, port, base: `http://localhost:${port}` };
}

export function jsonRequest(method: string, body: unknown): RequestInit {
  return {
    method,
    headers: { "Content-Type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  };
}
