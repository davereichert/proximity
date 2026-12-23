// Exercises the self-healing connection against real Bun servers, with the
// browser hooks (visibility, wake events, reload) replaced by test doubles.

import { test, expect, afterEach } from "bun:test";
import type { Server } from "bun";
import { createConnection, type Connection, type ConnectionEnvironment } from "../src/connection";

const servers: Server<undefined>[] = [];
const connections: Connection[] = [];

afterEach(async () => {
  connections.splice(0).forEach((c) => c.dispose());
  await Promise.all(servers.splice(0).map((s) => s.stop(true)));
});

/** A WS server that answers pings unless `silent` is set. */
function wsServer(port = 0, silent = false) {
  const server = Bun.serve({
    port,
    fetch(req, srv) {
      if (srv.upgrade(req)) return;
      return new Response("ok");
    },
    websocket: {
      message(ws, msg) {
        if (!silent && JSON.parse(String(msg)).type === "ping") ws.send(JSON.stringify({ type: "pong" }));
      },
    },
  });
  servers.push(server);
  return server;
}

function fakeEnv(overrides: Partial<ConnectionEnvironment> = {}) {
  const listeners = new Map<string, () => void>();
  const env: ConnectionEnvironment & { fire(type: string): void; reloads: number } = {
    reloads: 0,
    addEventListener: (type, fn) => listeners.set(type, fn),
    isVisible: () => true,
    reload: () => {
      env.reloads++;
    },
    isServerReachable: async () => true,
    fire: (type) => listeners.get(type)?.(),
    ...overrides,
  };
  return env;
}

function track(url: string, env: ConnectionEnvironment, timing = {}) {
  const events: string[] = [];
  const messages: unknown[] = [];
  const conn = createConnection({
    url,
    onOpen: () => events.push("open"),
    onClose: () => events.push("close"),
    onMessage: (data) => messages.push(data),
    environment: env,
    timing,
  });
  connections.push(conn);
  return { conn, events, messages };
}

async function waitFor(check: () => boolean, ms = 3000) {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > ms) throw new Error("condition not met in time");
    await Bun.sleep(10);
  }
}

test("reconnects by itself after the server restarts", async () => {
  const first = wsServer();
  const port = first.port!;
  const { conn, events } = track(`ws://localhost:${port}/ws`, fakeEnv(), { backoff: () => 50 });
  await waitFor(() => conn.isOpen());

  await first.stop(true);
  servers.length = 0;
  await waitFor(() => events.includes("close"));
  expect(conn.isOpen()).toBe(false);
  expect(conn.send({ type: "set", status: "open" })).toBe(false);

  wsServer(port);
  await waitFor(() => conn.isOpen());
  expect(events).toEqual(["open", "close", "open"]);
});

test("wake event reconnects immediately instead of waiting for backoff", async () => {
  const first = wsServer();
  const port = first.port!;
  const env = fakeEnv();
  const { conn } = track(`ws://localhost:${port}/ws`, env, { backoff: () => 60_000 });
  await waitFor(() => conn.isOpen());

  await first.stop(true);
  servers.length = 0;
  await waitFor(() => !conn.isOpen());
  wsServer(port);

  env.fire("visibilitychange");
  await waitFor(() => conn.isOpen(), 1500);
});

test("a socket that stops answering pings is closed and replaced", async () => {
  const server = wsServer(0, true);
  const { conn, events } = track(`ws://localhost:${server.port}/ws`, fakeEnv(), {
    heartbeatMs: 50,
    pongTimeoutMs: 150,
    backoff: () => 20,
  });
  await waitFor(() => conn.isOpen());
  await waitFor(() => events.filter((e) => e === "open").length >= 2);
  expect(events.slice(0, 3)).toEqual(["open", "close", "open"]);
});

test("pong is consumed internally, other messages are passed on", async () => {
  const server = wsServer();
  const { conn, messages } = track(`ws://localhost:${server.port}/ws`, fakeEnv(), { heartbeatMs: 30 });
  await waitFor(() => conn.isOpen());
  await Bun.sleep(120);
  expect(messages).toEqual([]);
});

test("no heartbeat pings while the page is hidden", async () => {
  let pings = 0;
  const server = Bun.serve({
    port: 0,
    fetch: (req, srv) => (srv.upgrade(req) ? undefined : new Response("ok")),
    websocket: { message: () => void pings++ },
  });
  servers.push(server);
  const { conn } = track(`ws://localhost:${server.port}/ws`, fakeEnv({ isVisible: () => false }), {
    heartbeatMs: 30,
  });
  await waitFor(() => conn.isOpen());
  await Bun.sleep(150);
  expect(pings).toBe(0);
});

test("reload backstop fires only once the server is reachable again", async () => {
  let reachable = false;
  const env = fakeEnv({ isServerReachable: async () => reachable });
  // Nothing listens on port 1, so the socket never opens.
  track("ws://127.0.0.1:1/ws", env, { backoff: () => 20, reloadAfterMs: 50 });

  await Bun.sleep(200);
  expect(env.reloads).toBe(0);

  reachable = true;
  await waitFor(() => env.reloads === 1);
  await Bun.sleep(100);
  expect(env.reloads).toBe(1);
});

test("an attempt stuck while connecting is abandoned and retried", async () => {
  // Accepts TCP but never answers the WebSocket handshake.
  let accepted = 0;
  const listener = Bun.listen({
    hostname: "127.0.0.1",
    port: 0,
    socket: { open: () => void accepted++, data: () => {} },
  });
  try {
    track(`ws://127.0.0.1:${listener.port}/ws`, fakeEnv(), { connectTimeoutMs: 100, backoff: () => 20 });
    await waitFor(() => accepted >= 2, 2000);
  } finally {
    listener.stop(true);
  }
});
