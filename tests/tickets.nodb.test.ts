// Runs without a database: the ticket API must fail safely and the status sign must keep working.

import { test, expect, beforeAll, afterAll } from "bun:test";
import { createSqlGetter } from "../src/server/db";
import { startTicketApp, jsonRequest, type TicketTestApp } from "./helpers/ticketApp";
import { connect } from "./helpers/wsClient";

let t: TicketTestApp;

beforeAll(() => {
  // Port 1 on loopback: nothing listens there, so every connection is refused.
  t = startTicketApp(createSqlGetter("postgres://x:y@127.0.0.1:1/none"));
});

afterAll(async () => {
  await t.app.stop();
});

test("API returns 503 when DB is unreachable", async () => {
  const res = await fetch(`${t.base}/api/tickets?view=today`);
  expect(res.status).toBe(503);
  const text = await res.text();
  expect(JSON.parse(text)).toEqual({ error: "Database unavailable" });
  expect(text).not.toMatch(/ERR_|ECONN|postgres/i);
});

test("API returns 503 when DATABASE_URL is missing", async () => {
  const noUrl = startTicketApp(createSqlGetter(undefined));
  try {
    const res = await fetch(`${noUrl.base}/api/tickets?view=today`);
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "Database unavailable" });
  } finally {
    await noUrl.app.stop();
  }
});

test("status sign still works without DB", async () => {
  const a = await connect(t.port);
  expect(await a.next()).toEqual({ type: "status", status: "closed" });
  a.send({ type: "set", status: "open" });
  expect(await a.next()).toEqual({ type: "status", status: "open" });
  a.close();
});

test("415 / 413 / 400 come before any DB access", async () => {
  const plain = await fetch(`${t.base}/api/tickets`, {
    method: "POST",
    headers: { "Content-Type": "text/plain" },
    body: JSON.stringify({ name: "a", problem: "p" }),
  });
  expect(plain.status).toBe(415);

  const big = await fetch(`${t.base}/api/tickets`, jsonRequest("POST", { name: "a", problem: "x".repeat(20_000) }));
  expect(big.status).toBe(413);

  const broken = await fetch(`${t.base}/api/tickets`, jsonRequest("POST", "{"));
  expect(broken.status).toBe(400);

  const invalid = await fetch(`${t.base}/api/tickets`, jsonRequest("POST", { name: { $gt: "" }, problem: "p" }));
  expect(invalid.status).toBe(400);

  const badView = await fetch(`${t.base}/api/tickets?view=all`);
  expect(badView.status).toBe(400);

  const badId = await fetch(`${t.base}/api/tickets/abc`, jsonRequest("PATCH", { registered: true }));
  expect(badId.status).toBe(400);

  const badDelete = await fetch(`${t.base}/api/tickets/1%20OR%201=1`, { method: "DELETE" });
  expect(badDelete.status).toBe(400);
});

test("no CORS headers", async () => {
  const res = await fetch(`${t.base}/api/tickets?view=today`, { headers: { Origin: "http://evil.test" } });
  expect(res.headers.get("access-control-allow-origin")).toBeNull();
});
