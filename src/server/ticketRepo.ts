// The ticket queries. Every value goes through the Bun.sql tagged template, so
// it is sent to Postgres as a bound parameter, never spliced into the SQL text.
// Never use sql.unsafe here.

import type { SQL } from "bun";
import type { Ticket, TicketInput, TicketPatch, TicketView } from "../shared/tickets";

const LIST_CAP = 500;
const REGISTERED_CAP = 10;

interface TicketRow {
  id: string;
  name: string;
  problem: string;
  created_at: Date;
  updated_at: Date;
  registered_at: Date | null;
}

function toTicket(row: TicketRow): Ticket {
  return {
    id: row.id,
    name: row.name,
    problem: row.problem,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
    registeredAt: row.registered_at ? row.registered_at.toISOString() : null,
  };
}

export async function listTickets(sql: SQL, view: TicketView, tz: string): Promise<Ticket[]> {
  // Start of a local calendar day, `daysBack` days ago. The interval is
  // subtracted before converting back to UTC so DST days stay calendar days.
  const dayStart = (daysBack: number) =>
    sql`((date_trunc('day', now() AT TIME ZONE ${tz}::text) - make_interval(days => ${daysBack}::int)) AT TIME ZONE ${tz}::text)`;

  let rows: TicketRow[];
  switch (view) {
    case "today":
      rows = await sql`
        SELECT id::text AS id, name, problem, created_at, updated_at, registered_at
        FROM tickets
        WHERE registered_at IS NULL AND created_at >= ${dayStart(0)}
        ORDER BY created_at DESC
        LIMIT ${LIST_CAP}`;
      break;
    case "yesterday":
      rows = await sql`
        SELECT id::text AS id, name, problem, created_at, updated_at, registered_at
        FROM tickets
        WHERE registered_at IS NULL AND created_at >= ${dayStart(1)} AND created_at < ${dayStart(0)}
        ORDER BY created_at DESC
        LIMIT ${LIST_CAP}`;
      break;
    case "week":
      rows = await sql`
        SELECT id::text AS id, name, problem, created_at, updated_at, registered_at
        FROM tickets
        WHERE registered_at IS NULL AND created_at >= ${dayStart(6)}
        ORDER BY created_at DESC
        LIMIT ${LIST_CAP}`;
      break;
    case "registered":
      rows = await sql`
        SELECT id::text AS id, name, problem, created_at, updated_at, registered_at
        FROM tickets
        WHERE registered_at IS NOT NULL
        ORDER BY registered_at DESC
        LIMIT ${REGISTERED_CAP}`;
      break;
  }
  return rows.map(toTicket);
}

export async function createTicket(sql: SQL, input: TicketInput): Promise<Ticket> {
  const [row] = await sql`
    INSERT INTO tickets (name, problem)
    VALUES (${input.name}, ${input.problem})
    RETURNING id::text AS id, name, problem, created_at, updated_at, registered_at`;
  return toTicket(row);
}

/** Applies the patch; returns null when no ticket has that id. */
export async function updateTicket(sql: SQL, id: string, patch: TicketPatch): Promise<Ticket | null> {
  const name = patch.name ?? null;
  const problem = patch.problem ?? null;
  const registered = patch.registered ?? null;
  const [row] = await sql`
    UPDATE tickets SET
      name          = COALESCE(${name}::text, name),
      problem       = COALESCE(${problem}::text, problem),
      registered_at = CASE
                        WHEN ${registered}::boolean IS NULL THEN registered_at
                        WHEN ${registered}::boolean THEN COALESCE(registered_at, now())
                        ELSE NULL
                      END,
      updated_at    = now()
    WHERE id = ${id}::bigint
    RETURNING id::text AS id, name, problem, created_at, updated_at, registered_at`;
  return row ? toTicket(row) : null;
}

/** Returns true when a ticket was deleted. */
export async function deleteTicket(sql: SQL, id: string): Promise<boolean> {
  const rows = await sql`DELETE FROM tickets WHERE id = ${id}::bigint RETURNING id`;
  return rows.length > 0;
}
