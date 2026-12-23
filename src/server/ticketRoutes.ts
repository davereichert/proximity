// HTTP handlers for /api/tickets. Order of checks for writes:
// content type -> size -> JSON parse -> validation -> database.

import type { SQL } from "bun";
import { MAX_BODY_BYTES } from "../shared/tickets";
import { parseTicketId, parseView, validateCreate, validatePatch, type Result } from "./validation";
import { createTicket, deleteTicket, listTickets, updateTicket } from "./ticketRepo";
import { isConnectionError } from "./db";

export interface TicketRouteDeps {
  getSql: () => SQL | null;
  timezone: string;
  onChange: () => void;
}

type IdRequest = Request & { params: { id: string } };

const json = (body: unknown, status = 200) => Response.json(body, { status });
const error = (status: number, message: string) => json({ error: message }, status);
const unavailable = () => error(503, "Database unavailable");

async function readJsonBody(req: Request): Promise<Result<unknown>> {
  const type = req.headers.get("content-type") ?? "";
  if (!type.toLowerCase().startsWith("application/json")) {
    return { ok: false, status: 415, error: "Expected application/json" };
  }
  const declared = Number(req.headers.get("content-length") ?? "0");
  if (declared > MAX_BODY_BYTES) return { ok: false, status: 413, error: "Request too large" };

  const text = await req.text();
  if (new TextEncoder().encode(text).length > MAX_BODY_BYTES) {
    return { ok: false, status: 413, error: "Request too large" };
  }
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return { ok: false, status: 400, error: "Invalid JSON" };
  }
}

export function createTicketRoutes(deps: TicketRouteDeps): Record<string, unknown> {
  /** Runs a DB operation, mapping a missing/unreachable DB to 503 and anything else to 500. */
  async function withDb(run: (sql: SQL) => Promise<Response>): Promise<Response> {
    const sql = deps.getSql();
    if (!sql) return unavailable();
    try {
      return await run(sql);
    } catch (err) {
      console.error("Ticket API database error:", err);
      return isConnectionError(err) ? unavailable() : error(500, "Internal error");
    }
  }

  return {
    "/api/tickets": {
      GET: async (req: Request) => {
        const view = parseView(new URL(req.url).searchParams.get("view"));
        if (!view.ok) return error(view.status, view.error);
        return withDb(async (sql) => json({ tickets: await listTickets(sql, view.value, deps.timezone) }));
      },
      POST: async (req: Request) => {
        const body = await readJsonBody(req);
        if (!body.ok) return error(body.status, body.error);
        const input = validateCreate(body.value);
        if (!input.ok) return error(input.status, input.error);
        return withDb(async (sql) => {
          const ticket = await createTicket(sql, input.value);
          deps.onChange();
          return json({ ticket }, 201);
        });
      },
    },
    "/api/tickets/:id": {
      PATCH: async (req: IdRequest) => {
        const id = parseTicketId(req.params.id);
        if (!id.ok) return error(id.status, id.error);
        const body = await readJsonBody(req);
        if (!body.ok) return error(body.status, body.error);
        const patch = validatePatch(body.value);
        if (!patch.ok) return error(patch.status, patch.error);
        return withDb(async (sql) => {
          const ticket = await updateTicket(sql, id.value, patch.value);
          if (!ticket) return error(404, "Ticket not found");
          deps.onChange();
          return json({ ticket });
        });
      },
      DELETE: async (req: IdRequest) => {
        const id = parseTicketId(req.params.id);
        if (!id.ok) return error(id.status, id.error);
        return withDb(async (sql) => {
          if (!(await deleteTicket(sql, id.value))) return error(404, "Ticket not found");
          deps.onChange();
          return new Response(null, { status: 204 });
        });
      },
    },
  };
}
