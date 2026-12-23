import { test, expect, beforeAll, afterAll } from "bun:test";
import { startServer, type App } from "../src/server/app";
import { connect } from "./helpers/wsClient";

let app: App;
let port: number;

beforeAll(() => {
  app = startServer({ port: 0, pages: {}, development: false });
  port = app.server.port!;
});

afterAll(async () => {
  await app.stop();
});

test("new client receives current status", async () => {
  const a = await connect(port);
  expect(await a.next()).toEqual({ type: "status", status: "closed" });
  a.close();
});

test("set broadcasts to all clients", async () => {
  const a = await connect(port);
  const b = await connect(port);
  await a.next();
  await b.next();

  a.send({ type: "set", status: "open" });
  expect(await a.next()).toEqual({ type: "status", status: "open" });
  expect(await b.next()).toEqual({ type: "status", status: "open" });

  a.send({ type: "set", status: "closed" });
  await a.next();
  await b.next();
  a.close();
  b.close();
});

test("ping gets pong only for the sender", async () => {
  const a = await connect(port);
  const b = await connect(port);
  await a.next();
  await b.next();

  a.send({ type: "ping" });
  expect(await a.next()).toEqual({ type: "pong" });
  expect(await b.silentFor(300)).toBe(true);
  a.close();
  b.close();
});

test("tickets-changed reaches only subscribers and carries no data", async () => {
  const a = await connect(port);
  const b = await connect(port);
  await a.next();
  await b.next();

  a.send({ type: "subscribe", topic: "tickets" });
  // Round-trip a ping so the subscribe is processed before publishing.
  a.send({ type: "ping" });
  expect(await a.next()).toEqual({ type: "pong" });

  app.publishTicketsChanged();
  expect(await a.next()).toEqual({ type: "tickets-changed" });
  expect(await b.silentFor(300)).toBe(true);
  a.close();
  b.close();
});

test("unknown topic subscribe is ignored", async () => {
  const a = await connect(port);
  await a.next();
  a.send({ type: "subscribe", topic: "status2" });
  a.send({ type: "subscribe", topic: { $ne: 1 } });
  a.send({ type: "ping" });
  expect(await a.next()).toEqual({ type: "pong" });

  app.publishTicketsChanged();
  expect(await a.silentFor(300)).toBe(true);
  a.close();
});

test("malformed messages change nothing", async () => {
  const a = await connect(port);
  expect(await a.next()).toEqual({ type: "status", status: "closed" });

  a.send("not json");
  a.send({ type: "set", status: "maybe" });
  a.send({ type: "set", status: { $ne: 1 } });
  a.send("null");
  a.send({ type: "ping" });
  expect(await a.next()).toEqual({ type: "pong" });

  const fresh = await connect(port);
  expect(await fresh.next()).toEqual({ type: "status", status: "closed" });
  a.close();
  fresh.close();
});

test("non-/ws paths 404", async () => {
  const res = await fetch(`http://localhost:${port}/nope`);
  expect(res.status).toBe(404);
});
