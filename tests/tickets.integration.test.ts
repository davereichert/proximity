// Runs against a real Postgres. Needs TEST_DATABASE_URL pointing at a database
// whose name ends in "_test" — every test drops and recreates the tickets table.

import { describe, test, expect, beforeEach, afterEach } from "bun:test";
import { SQL } from "bun";
import type { Ticket } from "../src/shared/tickets";
import { startTicketApp, jsonRequest, type TicketTestApp } from "./helpers/ticketApp";
import { connect } from "./helpers/wsClient";

const url = process.env.TEST_DATABASE_URL;

if (!url) {
  console.warn("tickets.integration: TEST_DATABASE_URL not set — skipping database tests");
}

describe.skipIf(!url)("ticket API against Postgres", () => {
  let sql: SQL;
  let t: TicketTestApp;

  beforeEach(async () => {
    if (!new URL(url!).pathname.endsWith("_test")) {
      throw new Error("Refusing to run: TEST_DATABASE_URL must point at a database ending in _test");
    }
    sql = new SQL(url!);
    await sql`DROP TABLE IF EXISTS tickets`;
    // Fixed schema file from the repo, no request data involved.
    await sql.unsafe(await Bun.file("db/init/01-schema.sql").text());
    t = startTicketApp(() => sql);
  });

  afterEach(async () => {
    await t.app.stop();
    await sql.close();
  });

  const create = async (name: string, problem = "p"): Promise<Ticket> => {
    const res = await fetch(`${t.base}/api/tickets`, jsonRequest("POST", { name, problem }));
    expect(res.status).toBe(201);
    return (await res.json()).ticket;
  };
  const list = async (view: string): Promise<Ticket[]> => {
    const res = await fetch(`${t.base}/api/tickets?view=${view}`);
    expect(res.status).toBe(200);
    return (await res.json()).tickets;
  };
  const patch = (id: string, body: unknown) => fetch(`${t.base}/api/tickets/${id}`, jsonRequest("PATCH", body));
  const names = (tickets: Ticket[]) => tickets.map((x) => x.name);

  test("create then list today", async () => {
    const ticket = await create("Jane", "Printer");
    expect(ticket.id).toMatch(/^[1-9][0-9]*$/);
    expect(ticket.registeredAt).toBeNull();
    expect(new Date(ticket.createdAt).toISOString()).toBe(ticket.createdAt);
    expect(await list("today")).toEqual([ticket]);
  });

  test("edit changes text and updated_at", async () => {
    const ticket = await create("Jane");
    await Bun.sleep(10);
    const res = await patch(ticket.id, { name: "Janet", problem: "Scanner" });
    expect(res.status).toBe(200);
    const updated: Ticket = (await res.json()).ticket;
    expect(updated.name).toBe("Janet");
    expect(updated.problem).toBe("Scanner");
    expect(updated.updatedAt > updated.createdAt).toBe(true);
  });

  test("tick moves ticket to registered, untick moves it back", async () => {
    const ticket = await create("Jane");
    await patch(ticket.id, { registered: true });
    expect(names(await list("today"))).toEqual([]);
    const registered = await list("registered");
    expect(names(registered)).toEqual(["Jane"]);
    expect(registered[0]!.registeredAt).not.toBeNull();

    await patch(ticket.id, { registered: false });
    expect(names(await list("today"))).toEqual(["Jane"]);
    expect(await list("registered")).toEqual([]);
  });

  test("ticking twice keeps original registeredAt", async () => {
    const ticket = await create("Jane");
    const first: Ticket = (await (await patch(ticket.id, { registered: true })).json()).ticket;
    await Bun.sleep(20);
    const second: Ticket = (await (await patch(ticket.id, { registered: true })).json()).ticket;
    expect(second.registeredAt).toBe(first.registeredAt);
  });

  test("registered tab returns max 10, newest-registered first", async () => {
    for (let i = 1; i <= 12; i++) {
      const ticket = await create(`T${i}`);
      await patch(ticket.id, { registered: true });
      await Bun.sleep(2);
    }
    const registered = await list("registered");
    expect(registered).toHaveLength(10);
    expect(registered[0]!.name).toBe("T12");
    expect(registered[9]!.name).toBe("T3");
  });

  test("delete removes; second delete and patch on it are 404", async () => {
    const ticket = await create("Jane");
    const del = await fetch(`${t.base}/api/tickets/${ticket.id}`, { method: "DELETE" });
    expect(del.status).toBe(204);
    expect(await del.text()).toBe("");
    expect(await list("today")).toEqual([]);

    expect((await fetch(`${t.base}/api/tickets/${ticket.id}`, { method: "DELETE" })).status).toBe(404);
    const res = await patch(ticket.id, { name: "x" });
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "Ticket not found" });
  });

  test("Zurich midnight boundaries", async () => {
    const insertAt = (name: string, offset: string) => sql`
      INSERT INTO tickets (name, problem, created_at)
      VALUES (${name}, 'p',
        ((date_trunc('day', now() AT TIME ZONE 'Europe/Zurich') + ${offset}::interval) AT TIME ZONE 'Europe/Zurich'))`;

    await insertAt("today+1m", "1 minute");
    await insertAt("yesterday-last", "-1 minute");
    await insertAt("yesterday-first", "-1 day 1 minute");
    await insertAt("two-days-ago", "-1 day -1 minute");
    await insertAt("week-first", "-6 days 1 minute");
    await insertAt("before-week", "-6 days -1 minute");

    expect(names(await list("today"))).toEqual(["today+1m"]);
    expect(names(await list("yesterday"))).toEqual(["yesterday-last", "yesterday-first"]);
    expect(names(await list("week"))).toEqual([
      "today+1m",
      "yesterday-last",
      "yesterday-first",
      "two-days-ago",
      "week-first",
    ]);
  });

  test("SQL injection payloads are stored verbatim and table survives", async () => {
    const name = "'); DROP TABLE tickets;--";
    const problem = "1' OR '1'='1";
    await create(name, problem);
    const [stored] = await list("today");
    expect(stored!.name).toBe(name);
    expect(stored!.problem).toBe(problem);
    const [{ count }] = await sql`SELECT count(*)::int AS count FROM tickets`;
    expect(count).toBe(1);

    expect((await patch("1%20OR%201=1", { registered: true })).status).toBe(400);
    expect((await fetch(`${t.base}/api/tickets?view=today'--`)).status).toBe(400);
    const [{ count: after }] = await sql`SELECT count(*)::int AS count FROM tickets WHERE registered_at IS NULL`;
    expect(after).toBe(1);
  });

  test("100-emoji name round-trips through DB CHECK", async () => {
    const name = "😀".repeat(100);
    await create(name);
    expect(names(await list("today"))).toEqual([name]);
  });

  test("writes publish tickets-changed", async () => {
    const ws = await connect(t.port);
    await ws.next(); // initial status
    ws.send({ type: "subscribe", topic: "tickets" });
    ws.send({ type: "ping" });
    expect(await ws.next()).toEqual({ type: "pong" });

    const ticket = await create("Jane");
    expect(await ws.next()).toEqual({ type: "tickets-changed" });
    await patch(ticket.id, { registered: true });
    expect(await ws.next()).toEqual({ type: "tickets-changed" });
    await fetch(`${t.base}/api/tickets/${ticket.id}`, { method: "DELETE" });
    expect(await ws.next()).toEqual({ type: "tickets-changed" });
    ws.close();
  });
});
