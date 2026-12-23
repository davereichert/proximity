# Ticket Storage, WebSocket Reconnect & Offline Deploy — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Persist hand-logged tickets in a PostgreSQL container, with edit / delete / "registered" on the records page, and make every page's WebSocket heal itself after iPad sleep.

**Architecture:** `index.ts` becomes a thin entry point that calls `startServer()` in `src/server/app.ts`. That function owns the status state, the WebSocket protocol (`set` / `ping` / `subscribe`) and the `/api/tickets` routes. The routes validate input in a pure module and query Postgres through `Bun.sql` tagged templates only, connecting as a least-privilege role created by a DB init script. On the client, a self-healing connection module (backoff, heartbeat, wake detection) replaces the one-shot socket in `src/store.ts`, and the records page refetches from the IP-locked API when a data-free `tickets-changed` signal arrives.

**Tech Stack:** Bun 1.4.5 (`Bun.serve`, `Bun.sql`, `bun test`), React 19, Zustand 5, PostgreSQL 17, nginx, Podman (`podman compose`).

**Spec:** `docs/superpowers/specs/2026-12-23-ticket-storage-design.md`

## Global Constraints

- Every SQL query that touches request data uses the `Bun.sql` tagged template. Never `sql.unsafe` with request data, and never string-built SQL. (The only `sql.unsafe` allowed is test setup running the fixed file `db/init/01-schema.sql`.)
- Limits: `name` is 1–100 characters and `problem` is 1–2000 characters, both counted in **Unicode code points** after trimming. JSON body max **16 KB** (16384 bytes).
- `:id` must match `^[1-9][0-9]{0,18}$`. `view` ∈ `today | yesterday | week | registered`.
- Control IPs: `192.168.4.11`, `192.168.4.12`.
- Time zone: env `APP_TIMEZONE`, default `Europe/Zurich`.
- Heartbeat every 10 s, pong timeout 5 s, backoff 0.5 s doubling and capped at 10 s, reload backstop after 120 s, and only once `fetch("/")` succeeds.
- Error bodies are `{ "error": "<short message>" }`. Never send DB error text to the client; log it with `console.error`.
- No ticket content (names, problems) is ever sent over `/ws`.
- Image names are fully qualified and pinned: `docker.io/oven/bun:1.4.5`, `docker.io/library/postgres:17-alpine`, `docker.io/library/nginx:1.27-alpine`.
- Dev and test Postgres comes from `podman compose -f docker-compose.yml -f docker-compose.dev.yml up -d db`. **Plan decision (deviates from the spec's filename):** the dev file is `docker-compose.dev.yml`, not `docker-compose.override.yml`, because compose loads an override file automatically and that would publish 5432 in production.
- Passwords are generated with `openssl rand -hex 32` (URL-safe, because they go inside `DATABASE_URL`). This replaces the spec's `base64` example, which can produce `/+=`.

## Review Focus

1. **Multi-byte input at the limit:** a name of exactly 100 emoji must be accepted by the app *and* the DB `CHECK`. JS `.length` counts UTF-16 units, so the validator must count code points. Tested in Task 1 (unit) and Task 5 (integration).
2. **Midnight in Zurich:** a ticket created 1 minute before local midnight belongs to *yesterday*, and 1 minute after belongs to *today*, even when the server runs in UTC. Tested in Task 5.
3. **Double tick / double submit:** ticking an already-registered ticket must keep its original `registered_at`, so it doesn't jump to the top of the Registered tab. Tested in Task 5. Double submit is prevented in Task 7 by disabling the button while the request is in flight.
4. **Ticket deleted on the other iPad:** `PATCH` and `DELETE` on a missing id return `404` (tested in Task 5). The card then disappears with an "already deleted" note (Task 7, manual check).
5. **iPad wakes while the server is down:** the page keeps retrying and never reloads into Safari's dead "can't open page" screen. Tested in Task 2 (`shouldTryReload` needs the server to be reachable). Also, the status sign must work while Postgres is down: tested in Task 5 (`/ws` works and the API returns `503` with an unreachable DB).

---

## File Map

| File | Responsibility |
|---|---|
| `src/shared/tickets.ts` (new) | `Ticket`, `TicketView`, `TicketPatch`, `TicketInput` types; limit constants. Imported by server and client. |
| `src/server/validation.ts` (new) | Pure input validation: id, view, create body, patch body. |
| `src/server/app.ts` (new) | `startServer()`: status state, WS protocol, mounts ticket routes. |
| `src/server/db.ts` (new) | Lazy `Bun.sql` client, connection-error classification, time zone resolution. |
| `src/server/ticketRepo.ts` (new) | The five fixed SQL queries and row → `Ticket` mapping. |
| `src/server/ticketRoutes.ts` (new) | HTTP handlers: body reading (type/size), validation, status codes, change notification. |
| `index.ts` (modify) | Thin entry: env → `startServer()`. |
| `src/reconnectPolicy.ts` (new) | Pure timing decisions for the client connection. |
| `src/connection.ts` (new) | Self-healing browser WebSocket. |
| `src/store.ts` (rewrite) | Zustand store on top of `connection.ts`; ticket-sync opt-in. |
| `src/ticketsApi.ts` (new) | `fetch` wrappers for `/api/tickets`. |
| `src/formatDate.ts` (new) | `23.12.2026 14:32` formatter. |
| `src/ControlPanel.tsx`, `src/DisplayPanel.tsx` (modify) | Reconnecting banner/marker; disabled buttons. |
| `src/TicketForm.tsx`, `src/RecordsView.tsx`, `src/TicketCard.tsx`, `src/workspace-entry.tsx`, `src/index.css` (modify) | Real data, edit/delete/registered, Registered tab. |
| `db/init/01-schema.sql`, `db/init/02-app-role.sh` (new) | Schema and least-privilege role, run once on an empty volume. |
| `docker-compose.yml`, `docker-compose.dev.yml` (new), `Dockerfile`, `.dockerignore`, `.env.example` (new) | Containers, secrets, pinning. |
| `nginx/default.conf`, `nginx/snippets/proxy.conf` (new), `nginx/snippets/control-ips.conf` (new) | IP locks for two iPads plus `/api/`. |
| `tests/*.test.ts` (new) | `bun test` suites. |
| `ARCHITECTURE.md`, `README.md` (modify) | Docs. |

---

### Task 1: Shared ticket types and input validation

**Files:**
- Create: `src/shared/tickets.ts`, `src/server/validation.ts`
- Test: `tests/validation.test.ts`

**Interfaces:**
- Produces (`src/shared/tickets.ts`):
  ```ts
  export const NAME_MAX = 100;
  export const PROBLEM_MAX = 2000;
  export const MAX_BODY_BYTES = 16384;
  export const TICKET_VIEWS = ["today", "yesterday", "week", "registered"] as const;
  export type TicketView = (typeof TICKET_VIEWS)[number];
  export interface Ticket { id: string; name: string; problem: string; createdAt: string; updatedAt: string; registeredAt: string | null }
  export interface TicketInput { name: string; problem: string }
  export interface TicketPatch { name?: string; problem?: string; registered?: boolean }
  export function codePointLength(s: string): number   // [...s].length
  ```
- Produces (`src/server/validation.ts`):
  ```ts
  export type Result<T> = { ok: true; value: T } | { ok: false; status: 400 | 413 | 415; error: string };
  export function parseTicketId(raw: string): Result<string>;
  export function parseView(raw: string | null): Result<TicketView>;
  export function validateCreate(body: unknown): Result<TicketInput>;
  export function validatePatch(body: unknown): Result<TicketPatch>;
  ```

- [ ] **Step 1: Write the failing tests** in `tests/validation.test.ts`:

```ts
import { test, expect, describe } from "bun:test";
import { parseTicketId, parseView, validateCreate, validatePatch } from "../src/server/validation";

const bad = (r: { ok: boolean }) => expect(r.ok).toBe(false);

describe("validateCreate", () => {
  test("accepts and trims", () => {
    expect(validateCreate({ name: "  Jane  ", problem: " Printer \n broken " }))
      .toEqual({ ok: true, value: { name: "Jane", problem: "Printer \n broken" } });
  });
  test("normalises CRLF and CR to LF", () => {
    expect(validateCreate({ name: "a", problem: "x\r\ny\rz" }))
      .toEqual({ ok: true, value: { name: "a", problem: "x\ny\nz" } });
  });
  test("100 emoji name is allowed, 101 is not", () => {
    expect(validateCreate({ name: "😀".repeat(100), problem: "p" }).ok).toBe(true);
    bad(validateCreate({ name: "😀".repeat(101), problem: "p" }));
  });
  test("problem limit 2000", () => {
    expect(validateCreate({ name: "a", problem: "x".repeat(2000) }).ok).toBe(true);
    bad(validateCreate({ name: "a", problem: "x".repeat(2001) }));
  });
  test("rejects empty / whitespace-only", () => {
    bad(validateCreate({ name: "   ", problem: "p" }));
    bad(validateCreate({ name: "a", problem: "\n\t " }));
  });
  test("rejects wrong types incl. operator objects", () => {
    bad(validateCreate({ name: { $gt: "" }, problem: "p" }));
    bad(validateCreate({ name: 1, problem: "p" }));
    bad(validateCreate({ name: ["a"], problem: "p" }));
    bad(validateCreate({ name: null, problem: "p" }));
  });
  test("rejects missing and unknown keys", () => {
    bad(validateCreate({ name: "a" }));
    bad(validateCreate({ name: "a", problem: "p", id: "5" }));
    bad(validateCreate({ name: "a", problem: "p", registered: true }));
  });
  test("rejects non-object bodies", () => {
    for (const b of [null, [], "x", 5, true]) bad(validateCreate(b));
  });
  test("rejects control characters except \\n and \\t", () => {
    bad(validateCreate({ name: "a\u0000b", problem: "p" }));
    bad(validateCreate({ name: "a", problem: "p\u001bq" }));
    expect(validateCreate({ name: "a", problem: "p\tq" }).ok).toBe(true);
  });
  test("SQL payloads are just text", () => {
    const name = "'); DROP TABLE tickets;--";
    expect(validateCreate({ name, problem: "p" })).toEqual({ ok: true, value: { name, problem: "p" } });
  });
  test("errors are status 400", () => {
    expect(validateCreate({})).toMatchObject({ ok: false, status: 400 });
  });
});

describe("validatePatch", () => {
  test("accepts any non-empty subset", () => {
    expect(validatePatch({ registered: true })).toEqual({ ok: true, value: { registered: true } });
    expect(validatePatch({ name: " B " })).toEqual({ ok: true, value: { name: "B" } });
  });
  test("rejects empty patch, unknown keys, wrong types", () => {
    bad(validatePatch({}));
    bad(validatePatch({ registered_at: null }));
    bad(validatePatch({ registered: "true" }));
    bad(validatePatch({ registered: 1 }));
    bad(validatePatch({ name: "" }));
  });
});

describe("parseTicketId", () => {
  test("accepts positive integers", () => {
    expect(parseTicketId("1")).toEqual({ ok: true, value: "1" });
    expect(parseTicketId("9223372036854775807").ok).toBe(true);
  });
  test("rejects everything else", () => {
    for (const s of ["0", "-1", "01", "1e3", "1.0", " 1", "1; DROP TABLE tickets", "", "12345678901234567890"]) bad(parseTicketId(s));
  });
});

describe("parseView", () => {
  test("allowlist only", () => {
    expect(parseView("registered")).toEqual({ ok: true, value: "registered" });
    for (const v of [null, "", "all", "Today", "today;--"]) bad(parseView(v));
  });
});
```

- [ ] **Step 2: Run to verify it fails.** Run `bun test tests/validation.test.ts`. Expected: FAIL (cannot resolve `../src/server/validation`).

- [ ] **Step 3: Implement `src/shared/tickets.ts` and `src/server/validation.ts`** with the interfaces above. Order for each text field: check it's a string, then CRLF/CR → LF, trim, non-empty, `codePointLength` ≤ max, and reject `/[\u0000-\u0008\u000B-\u001F\u007F]/` (after CR normalisation, which leaves `\n` (0x0A) and `\t` (0x09) allowed). Objects are accepted only if `typeof b === "object" && b !== null && !Array.isArray(b)`. Key allowlists: create `{name, problem}` (both required); patch `{name, problem, registered}` (at least one). Error messages are short and generic (e.g. `"Invalid name"`). `parseTicketId` additionally requires `BigInt(raw) <= 9223372036854775807n`.

- [ ] **Step 4: Run to verify it passes.** Run `bun test tests/validation.test.ts`. Expected: all pass. Then run `bunx tsc --noEmit`. Expected: no errors.

- [ ] **Step 5: Commit**

```bash
git add src/shared/tickets.ts src/server/validation.ts tests/validation.test.ts
git commit -m "feat: ticket types and strict input validation"
```

---

### Task 2: Reconnect timing policy (pure)

**Files:**
- Create: `src/reconnectPolicy.ts`
- Test: `tests/reconnectPolicy.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export const HEARTBEAT_INTERVAL_MS = 10_000;
  export const PONG_TIMEOUT_MS = 5_000;
  export const MAX_BACKOFF_MS = 10_000;
  export const RELOAD_AFTER_MS = 120_000;
  export function backoffDelay(attempt: number): number;            // attempt 0 → 500
  export function isHeartbeatOverdue(pingSentAt: number | null, lastMessageAt: number, now: number): boolean;
  export function shouldTryReload(disconnectedSince: number | null, now: number): boolean;
  ```

- [ ] **Step 1: Write the failing tests**

```ts
import { test, expect } from "bun:test";
import { backoffDelay, isHeartbeatOverdue, shouldTryReload } from "../src/reconnectPolicy";

test("backoff doubles from 500ms and caps at 10s", () => {
  expect([0, 1, 2, 3, 4, 5, 6, 50].map(backoffDelay)).toEqual([500, 1000, 2000, 4000, 8000, 10000, 10000, 10000]);
});
test("heartbeat overdue only when a ping is unanswered for 5s", () => {
  expect(isHeartbeatOverdue(null, 0, 99_999)).toBe(false);
  expect(isHeartbeatOverdue(1000, 500, 5999)).toBe(false);
  expect(isHeartbeatOverdue(1000, 500, 6000)).toBe(true);
  expect(isHeartbeatOverdue(1000, 1200, 9000)).toBe(false); // message arrived after ping
});
test("reload backstop only after 120s disconnected", () => {
  expect(shouldTryReload(null, 1e9)).toBe(false);
  expect(shouldTryReload(0, 119_999)).toBe(false);
  expect(shouldTryReload(0, 120_000)).toBe(true);
});
```

- [ ] **Step 2: Run to verify it fails.** Run `bun test tests/reconnectPolicy.test.ts`. Expected: FAIL (module not found).
- [ ] **Step 3: Implement `src/reconnectPolicy.ts`** with the interfaces above. `backoffDelay` must not overflow for large attempts: clamp the exponent first.
- [ ] **Step 4: Run to verify it passes.** Run `bun test tests/reconnectPolicy.test.ts`. Expected: PASS.
- [ ] **Step 5: Commit**

```bash
git add src/reconnectPolicy.ts tests/reconnectPolicy.test.ts
git commit -m "feat: pure reconnect/heartbeat timing policy"
```

---

### Task 3: Server refactor — `startServer()` with ping and ticket-topic subscribe

**Files:**
- Create: `src/server/app.ts`
- Modify: `index.ts` (whole file becomes the entry shim)
- Test: `tests/socket.test.ts`

**Interfaces:**
- Consumes: nothing from earlier tasks.
- Produces:
  ```ts
  import type { Server } from "bun";
  export interface AppOptions {
    port: number;                       // 0 in tests
    hostname?: string;                  // default "0.0.0.0"
    pages: Record<string, unknown>;     // HTML imports keyed by path; {} in tests
    apiRoutes?: Record<string, unknown>;// Task 5 passes ticket routes here
    development: boolean;
  }
  export interface App { server: Server; publishTicketsChanged(): void; stop(): Promise<void> }
  export function startServer(opts: AppOptions): App;
  export const STATUS_TOPIC = "status";
  export const TICKETS_TOPIC = "tickets";
  ```
- WebSocket protocol (client → server): `{type:"set", status:"open"|"closed"}` (existing), `{type:"ping"}` → reply `{type:"pong"}` **to the sender only**, `{type:"subscribe", topic:"tickets"}` → `ws.subscribe(TICKETS_TOPIC)`; any other topic is ignored. Server → client: `{type:"status", status}`, `{type:"pong"}`, `{type:"tickets-changed"}`.

- [ ] **Step 1: Write the failing tests** in `tests/socket.test.ts`. Write a helper `connect(port)` that opens `ws://localhost:${port}/ws` and returns `{ ws, next(): Promise<any> }`, queueing parsed messages. Start one app in `beforeAll` with `startServer({ port: 0, pages: {}, development: false })` and stop it in `afterAll`. Tests:
  - `"new client receives current status"`: first message `{type:"status", status:"closed"}`.
  - `"set broadcasts to all clients"`: A sends `set open`, and both A and B receive `{type:"status", status:"open"}`. Reset to `closed` afterwards.
  - `"ping gets pong only for the sender"`: A pings, A gets `{type:"pong"}`, and B receives nothing within 300 ms.
  - `"tickets-changed reaches only subscribers and carries no data"`: A subscribes to `tickets`, B doesn't. After `app.publishTicketsChanged()`, A's message `toEqual({type:"tickets-changed"})` (exact, so no extra fields), and B gets nothing within 300 ms.
  - `"unknown topic subscribe is ignored"`: subscribe to `status2`. No error, and the connection still answers ping.
  - `"malformed messages change nothing"`: send `"not json"`, `{type:"set", status:"maybe"}` and `{type:"set", status:{"$ne":1}}`. A later ping still gets a pong, and a fresh client still sees the prior status.
  - `"non-/ws paths 404"`: `fetch(`http://localhost:${port}/nope`)` returns status 404.
- [ ] **Step 2: Run to verify it fails.** Run `bun test tests/socket.test.ts`. Expected: FAIL (module not found).
- [ ] **Step 3: Implement `startServer` in `src/server/app.ts`.** Move the logic from the current `index.ts`, with `routes: { ...opts.pages, ...(opts.apiRoutes ?? {}) }`. Rewrite `index.ts` to import the three HTML files and call `startServer({ port: Number(process.env.PORT) || 3000, pages: { "/": control, "/display": display, "/ticket": workspace, "/records": workspace }, development: process.env.NODE_ENV !== "production" })`, keeping the two `console.log` lines.
- [ ] **Step 4: Run to verify it passes.** Run `bun test tests/socket.test.ts`. Expected: PASS. Then run `bun index.ts`, open `http://localhost:3000/` and `/display` in two tabs, toggle the status, and confirm both update. Stop the server.
- [ ] **Step 5: Commit**

```bash
git add src/server/app.ts index.ts tests/socket.test.ts
git commit -m "refactor: startServer() with ping/pong and tickets topic"
```

---

### Task 4: Postgres container, least-privilege role, secrets, pinning

**Files:**
- Create: `db/init/01-schema.sql`, `db/init/02-app-role.sh`, `docker-compose.dev.yml`, `.env.example`
- Modify: `docker-compose.yml`, `Dockerfile` (line 1), `.dockerignore`

**Interfaces:**
- Produces: table `tickets` exactly as in the spec's **Schema** section, with both indexes (copy verbatim into `01-schema.sql`); role `proxydisplay_app`; database `proxydisplay`; env names `POSTGRES_PASSWORD`, `APP_DB_PASSWORD`, `DATABASE_URL`, `APP_TIMEZONE`, `TEST_DATABASE_URL`.

- [ ] **Step 1: Write `db/init/01-schema.sql`** (the spec's Schema block, no `IF NOT EXISTS`, because it only runs on an empty volume).

- [ ] **Step 2: Write `db/init/02-app-role.sh`.** This is the security-relevant body, so it's given exactly:

```sh
#!/bin/sh
set -eu
: "${APP_DB_PASSWORD:?APP_DB_PASSWORD must be set}"
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" \
     -v app_pw="$APP_DB_PASSWORD" -v db="$POSTGRES_DB" <<'EOSQL'
CREATE ROLE proxydisplay_app LOGIN PASSWORD :'app_pw';
REVOKE ALL ON DATABASE :"db" FROM PUBLIC;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT CONNECT ON DATABASE :"db" TO proxydisplay_app;
GRANT USAGE ON SCHEMA public TO proxydisplay_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON tickets TO proxydisplay_app;
GRANT USAGE, SELECT ON SEQUENCE tickets_id_seq TO proxydisplay_app;
EOSQL
```
  Run `chmod +x db/init/02-app-role.sh`.

- [ ] **Step 3: Update `docker-compose.yml`.**
  - `app`: `image` built from `.`; `environment: DATABASE_URL: postgres://proxydisplay_app:${APP_DB_PASSWORD:?}@db:5432/proxydisplay`, `APP_TIMEZONE: Europe/Zurich`; `depends_on: { db: { condition: service_healthy } }`.
  - New `db`: `image: docker.io/library/postgres:17-alpine`, `restart: unless-stopped`, `environment: POSTGRES_USER: postgres, POSTGRES_PASSWORD: ${POSTGRES_PASSWORD:?}, POSTGRES_DB: proxydisplay, APP_DB_PASSWORD: ${APP_DB_PASSWORD:?}`, `volumes: [pgdata:/var/lib/postgresql/data, ./db/init:/docker-entrypoint-initdb.d:ro,z]`, `healthcheck: test: ["CMD-SHELL", "pg_isready -U postgres -d proxydisplay"], interval: 5s, timeout: 3s, retries: 10`. **No `ports:`.**
  - `nginx`: `image: docker.io/library/nginx:1.27-alpine`; add `:z` to its volume mount.
  - Top-level `volumes: { pgdata: {} }`.
  - `Dockerfile` line 1 becomes `FROM docker.io/oven/bun:1.4.5 AS base`.

- [ ] **Step 4: Write `docker-compose.dev.yml`.** It contains only `services: db: ports: ["127.0.0.1:5432:5432"]`, with a header comment: "Dev/test only. Never use in production. Usage: `podman compose -f docker-compose.yml -f docker-compose.dev.yml up -d db`".

- [ ] **Step 5: Write `.env.example`** with `POSTGRES_PASSWORD=change-me`, `APP_DB_PASSWORD=change-me`, a comment `# generate each with: openssl rand -hex 32`, plus commented dev lines `# DATABASE_URL=postgres://proxydisplay_app:<APP_DB_PASSWORD>@localhost:5432/proxydisplay` and `# TEST_DATABASE_URL=postgres://postgres:<POSTGRES_PASSWORD>@localhost:5432/proxydisplay_test`. Append to `.dockerignore`: `.env`, `.env.*`, `!.env.example`, `db/`, `tests/`, `docs/`.

- [ ] **Step 6: Verify the container and the privileges.** Create `.env` from the example with real hex passwords, then:

```bash
podman compose -f docker-compose.yml -f docker-compose.dev.yml up -d db
podman compose exec db psql -U postgres -d proxydisplay -c '\d tickets'
podman compose exec -e PGPASSWORD="$APP_DB_PASSWORD" db psql -h localhost -U proxydisplay_app -d proxydisplay \
  -c "INSERT INTO tickets (name, problem) VALUES ('t','t') RETURNING id;" -c "DELETE FROM tickets;" -c "DROP TABLE tickets;"
podman compose exec db createdb -U postgres proxydisplay_test
```
  Expected: `\d` shows the 6 columns and 2 indexes. INSERT returns an id, DELETE succeeds, and `DROP TABLE` fails with `must be owner of table tickets`. `podman compose config` prints no errors. `podman port` on the db container (without the dev file) shows nothing.

- [ ] **Step 7: Commit** (never `.env`):

```bash
git add db/ docker-compose.yml docker-compose.dev.yml Dockerfile .dockerignore .env.example
git commit -m "feat: postgres container with least-privilege app role"
```

---

### Task 5: Ticket repository and `/api/tickets` routes

**Files:**
- Create: `src/server/db.ts`, `src/server/ticketRepo.ts`, `src/server/ticketRoutes.ts`
- Modify: `src/server/app.ts` (accept routes), `index.ts` (wire DB + routes)
- Test: `tests/tickets.integration.test.ts`, `tests/tickets.nodb.test.ts`

**Interfaces:**
- Consumes: Task 1 (`validation.ts`, `shared/tickets.ts`), Task 3 (`startServer`, `apiRoutes`, `publishTicketsChanged`), Task 4 (schema file).
- Produces:
  ```ts
  // db.ts
  import type { SQL } from "bun";
  export function createSqlGetter(url: string | undefined): () => SQL | null; // lazy, one client, null + one log line if url missing
  export function isConnectionError(err: unknown): boolean;  // code starts with "ERR_POSTGRES_CONNECTION" or is ECONNREFUSED/ENOTFOUND/ETIMEDOUT
  export function resolveTimezone(raw: string | undefined): string; // validated via Intl.supportedValuesOf("timeZone"), default "Europe/Zurich"
  // ticketRepo.ts
  export function listTickets(sql: SQL, view: TicketView, tz: string): Promise<Ticket[]>;
  export function createTicket(sql: SQL, input: TicketInput): Promise<Ticket>;
  export function updateTicket(sql: SQL, id: string, patch: TicketPatch): Promise<Ticket | null>;
  export function deleteTicket(sql: SQL, id: string): Promise<boolean>;
  // ticketRoutes.ts
  export interface TicketRouteDeps { getSql: () => SQL | null; timezone: string; onChange: () => void }
  export function createTicketRoutes(deps: TicketRouteDeps): Record<string, unknown>; // keys "/api/tickets", "/api/tickets/:id"
  ```
- Note on `startServer`: `onChange` must call `app.publishTicketsChanged()`, but the routes are built before the app exists. Pass a closure that references a `let app` assigned after `startServer` returns.

**SQL (fixed queries, all via tagged template):**
- Select columns everywhere: `id::text AS id, name, problem, created_at, updated_at, registered_at`. Map to `Ticket` with `.toISOString()`; `registeredAt` is `null` when null.
- Local day start: `(date_trunc('day', now() AT TIME ZONE ${tz}::text) AT TIME ZONE ${tz}::text)`. For yesterday and week, subtract the interval **before** the outer `AT TIME ZONE` (so DST days are calendar days): `((date_trunc('day', now() AT TIME ZONE ${tz}::text) - interval '1 day') AT TIME ZONE ${tz}::text)`.
- `today` / `yesterday` / `week`: `registered_at IS NULL`, the range per the spec, `ORDER BY created_at DESC LIMIT 500` (plan decision: a safety cap).
- `registered`: `registered_at IS NOT NULL ORDER BY registered_at DESC LIMIT 10`.
- `updateTicket`: one static statement:
  ```sql
  UPDATE tickets SET
    name          = COALESCE(${patch.name ?? null}::text, name),
    problem       = COALESCE(${patch.problem ?? null}::text, problem),
    registered_at = CASE WHEN ${patch.registered ?? null}::boolean IS NULL THEN registered_at
                         WHEN ${patch.registered ?? null}::boolean THEN COALESCE(registered_at, now())
                         ELSE NULL END,
    updated_at    = now()
  WHERE id = ${id}::bigint
  RETURNING <columns>
  ```
- `deleteTicket`: `DELETE ... WHERE id = ${id}::bigint RETURNING id`. Return true if a row was deleted.

**Route behaviour:**
- `getSql()` returns null → `503 {"error":"Database unavailable"}`. A thrown `isConnectionError` → 503. Any other throw → 500 `{"error":"Internal error"}`, logged.
- `POST` / `PATCH`: Content-Type must start with `application/json` (else 415). `Content-Length` > 16384 → 413. Then read `req.text()` and check its UTF-8 byte length ≤ 16384 (else 413). `JSON.parse` failure → 400. Then validate.
- Status codes: `GET` 200 `{tickets}`, `POST` 201 `{ticket}`, `PATCH` 200 `{ticket}` or 404, `DELETE` 204 (empty body) or 404. Call `onChange()` after every successful write.
- No CORS headers on any response.

- [ ] **Step 1: Write `tests/tickets.nodb.test.ts`** (always runs). It starts the app with `getSql: createSqlGetter("postgres://x:y@127.0.0.1:1/none")` (an unreachable port).
  - `"API returns 503 when DB is unreachable"`: `GET /api/tickets?view=today` gives 503 with body `{error:"Database unavailable"}`, and the body contains no `ERR_` or `ECONN` text.
  - `"status sign still works without DB"`: a WS client receives `{type:"status"}`, and `set open` round-trips.
  - `"415 / 413 / 400 come before any DB access"`: `POST` with `text/plain` → 415, a 20 000-byte JSON body → 413, `{` → 400, `?view=all` → 400, `PATCH /api/tickets/abc` → 400.
  - `"no CORS headers"`: `GET` with `Origin: http://evil.test` → the response has no `access-control-allow-origin`.

- [ ] **Step 2: Write `tests/tickets.integration.test.ts`** with `describe.skipIf(!process.env.TEST_DATABASE_URL)`. In `beforeAll`, **refuse to run unless the URL path ends in `_test`** (throw). Before each test, connect with `new SQL(url)`, run `DROP TABLE IF EXISTS tickets` and `sql.unsafe(await Bun.file("db/init/01-schema.sql").text())`, then start the app on port 0 with that client and `timezone: "Europe/Zurich"`. Tests:
  - `"create then list today"`: POST → 201. The ticket has a string `id`, `registeredAt: null` and ISO `createdAt`. `GET ?view=today` contains it.
  - `"edit changes text and updated_at"`: the PATCH name is reflected, and `updatedAt` > `createdAt`.
  - `"tick moves ticket to registered, untick moves it back"`: after the tick it's absent from today and present in registered; after the untick the reverse.
  - `"ticking twice keeps original registeredAt"`: tick, wait 20 ms, tick again → the same `registeredAt`.
  - `"registered tab returns max 10, newest-registered first"`: create 12 and tick them in order → 10 items, the first being the last ticked.
  - `"delete removes; second delete and patch on it are 404"`.
  - `"Zurich midnight boundaries"`: insert directly via `sql` with `created_at` = local-midnight ± 1 minute, computed in SQL with the same expression. Then −1 min appears only in `yesterday` (and in `week`), and +1 min only in `today` (and in `week`). Also insert `start - 7 days + 1 min` (in `week`) and `start - 7 days - 1 min` (not in `week`).
  - `"SQL injection payloads are stored verbatim and table survives"`: POST name `"'); DROP TABLE tickets;--"`, problem `"1' OR '1'='1"`. GET returns them byte-identical, and `SELECT count(*) FROM tickets` still works. `PATCH /api/tickets/1%20OR%201=1` → 400. `GET ?view=today'--` → 400.
  - `"100-emoji name round-trips through DB CHECK"`: 201, and GET returns the identical string.
  - `"writes publish tickets-changed"`: a subscribed WS client gets `{type:"tickets-changed"}` after POST, PATCH and DELETE.

- [ ] **Step 3: Run to verify they fail.** With the dev DB up and `TEST_DATABASE_URL` set, run `bun test tests/tickets.nodb.test.ts tests/tickets.integration.test.ts`. Expected: FAIL (modules not found).

- [ ] **Step 4: Implement `db.ts`, `ticketRepo.ts` and `ticketRoutes.ts`,** then wire them into `index.ts`: `const getSql = createSqlGetter(process.env.DATABASE_URL); const tz = resolveTimezone(process.env.APP_TIMEZONE);` and pass `apiRoutes: createTicketRoutes({ getSql, timezone: tz, onChange: () => app.publishTicketsChanged() })`. Bun routes: `"/api/tickets": { GET, POST }`, `"/api/tickets/:id": { PATCH, DELETE }` (read `req.params.id`).

- [ ] **Step 5: Run all tests.** Run `bun test`. Expected: all pass, with integration tests running (not skipped) while `TEST_DATABASE_URL` is set. Then run `bunx tsc --noEmit`. Expected: clean. Then run `grep -rn "unsafe" src/`. Expected: no matches.

- [ ] **Step 6: Commit**

```bash
git add src/server/ index.ts tests/tickets.*.test.ts
git commit -m "feat: /api/tickets backed by Postgres with parameterised queries"
```

---

### Task 6: Self-healing client connection and reconnect UI

**Files:**
- Create: `src/connection.ts`
- Modify: `src/store.ts` (rewrite), `src/ControlPanel.tsx`, `src/DisplayPanel.tsx`, `src/index.css`

**Interfaces:**
- Consumes: Task 2 (`reconnectPolicy.ts`), the Task 3 WS protocol.
- Produces:
  ```ts
  // connection.ts
  export interface Connection { send(msg: object): boolean; isOpen(): boolean }
  export function createConnection(opts: {
    url: string;
    onOpen(): void; onClose(): void; onMessage(data: unknown): void;
  }): Connection;
  // store.ts
  export type SupportStatus = "open" | "closed";
  interface SupportStore { status: SupportStatus; connected: boolean; ticketsVersion: number; setStatus(s: SupportStatus): void }
  export const useSupportStore: UseBoundStore<StoreApi<SupportStore>>;
  export function enableTicketSync(): void;  // idempotent
  ```

**Behaviour of `createConnection`** (the spec's "Connection health" section is authoritative):
- On `close`/`error`: schedule a reconnect after `backoffDelay(attempt++)`. On `open`: `attempt = 0`, `disconnectedSince = null`.
- On `visibilitychange` (to visible), `pageshow`, `focus` and `online`: if not `OPEN`/`CONNECTING`, cancel the pending timer and reconnect now. If `OPEN`, send a ping immediately (this catches half-open sockets right after wake).
- Every `HEARTBEAT_INTERVAL_MS` while `document.visibilityState === "visible"` and the socket is open: send `{type:"ping"}` and set `pingSentAt`. Any incoming message updates `lastMessageAt`. A 1 s check timer calls `isHeartbeatOverdue`; if true, `socket.close()` (then the reconnect path runs).
- Before each reconnect attempt, if `shouldTryReload(disconnectedSince, now)`: `fetch("/", { cache: "no-store" })`. If `res.ok`, call `location.reload()` and stop; otherwise continue retrying.
- `pong` messages are consumed internally and not passed to `onMessage`. `send` returns false and does nothing unless the socket is `OPEN`.

**Store:** a single module-level connection to `${ws|wss}://${location.host}/ws`. `onOpen` sets `connected: true`; if ticket sync is enabled, it sends `{type:"subscribe", topic:"tickets"}` and increments `ticketsVersion` (refetch after reconnect). `onClose` sets `connected: false`. Messages: `status` → set status; `tickets-changed` → `ticketsVersion + 1`. `enableTicketSync()` sets the flag and subscribes immediately if open.

- [ ] **Step 1: Implement `src/connection.ts` and rewrite `src/store.ts`** per the above.
- [ ] **Step 2: Update `ControlPanel.tsx`.** When `!connected`, render `<div className="connection-banner" role="alert">Reconnecting…</div>` above the status banner and set `disabled` on both switch buttons. Add `.connection-banner` (amber background, using a new `--warning-amber: #f59e0b` custom property in `:root`) and `.switch-btn:disabled { opacity: .4; cursor: not-allowed; }` to the Control section of `index.css`.
- [ ] **Step 3: Update `DisplayPanel.tsx`.** When `!connected`, render a small fixed corner dot `<span className="display-offline-dot" aria-label="reconnecting" />` (8 px, grey, bottom-right). The sign keeps showing the last status.
- [ ] **Step 4: Run the automated checks.** Run `bun test && bunx tsc --noEmit`. Expected: all pass, clean.
- [ ] **Step 5: Manual verification.** Run `bun --hot index.ts` with two tabs, `/` and `/display`.
  - (a) Stop the server: within ~1 s the control page shows "Reconnecting…" with disabled buttons, and the display shows the dot. Restart: both recover within ≤10 s without a reload, and the status matches.
  - (b) Change the status from tab A while tab B is in a background window for >30 s, then focus B: it shows the new status at once.
  - (c) Keep the server down for >2 min, then restart it: the page reloads once and works.
  - (d) In Safari Web Inspector on an iPad (or the iOS Simulator), lock the device for 2 min, change the status on the other device, unlock: the status is correct and buttons work with no manual reload.
- [ ] **Step 6: Commit**

```bash
git add src/connection.ts src/store.ts src/ControlPanel.tsx src/DisplayPanel.tsx src/index.css
git commit -m "fix: self-healing websocket with heartbeat, wake detection and reconnect UI"
```

---

### Task 7: Ticket form, records page, and cards on real data

**Files:**
- Create: `src/ticketsApi.ts`, `src/formatDate.ts`, `tests/formatDate.test.ts`
- Modify: `src/TicketForm.tsx`, `src/RecordsView.tsx`, `src/TicketCard.tsx`, `src/workspace-entry.tsx`, `src/index.css`

**Interfaces:**
- Consumes: Task 1 types and limits, the Task 5 API contract, Task 6 `useSupportStore` (`ticketsVersion`) and `enableTicketSync`.
- Produces:
  ```ts
  // ticketsApi.ts — throws ApiError on non-2xx or network failure (status 0)
  export class ApiError extends Error { constructor(public status: number, message: string) }
  export function listTickets(view: TicketView): Promise<Ticket[]>;
  export function createTicket(input: TicketInput): Promise<Ticket>;
  export function updateTicket(id: string, patch: TicketPatch): Promise<Ticket>;
  export function deleteTicket(id: string): Promise<void>;
  // formatDate.ts
  export function formatDateTime(iso: string, timeZone?: string): string; // "23.12.2026 14:32"
  // TicketCard props
  interface TicketCardProps { ticket: Ticket; view: TicketView; onRemoved(id: string): void; onUpdated(t: Ticket): void }
  ```

- [ ] **Step 1: Write the failing test** `tests/formatDate.test.ts`: `formatDateTime("2026-12-23T13:32:00Z", "Europe/Zurich")` → `"23.12.2026 14:32"`, and `formatDateTime("2026-07-01T22:05:00Z", "Europe/Zurich")` → `"02.07.2026 00:05"`.
- [ ] **Step 2: Run to verify it fails.** Run `bun test tests/formatDate.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement `formatDate.ts`** (build the string from `Intl.DateTimeFormat(...).formatToParts`, using `hourCycle: "h23"`, so the output doesn't depend on locale punctuation) and `ticketsApi.ts` (always send `Content-Type: application/json` on POST/PATCH; parse `{error}` for messages).
- [ ] **Step 4: Run to verify it passes.** Run `bun test tests/formatDate.test.ts`. Expected: PASS.
- [ ] **Step 5: Update `TicketForm.tsx`.** On submit, call `createTicket`, with a `submitting` state that disables the button and shows "Saving…". On success, keep the existing confirmation and 1.5 s redirect. On failure, show `<p className="ticket-form__error" role="alert">Could not save the ticket — please try again.</p>` and keep the inputs. Add `maxLength={NAME_MAX}` / `maxLength={PROBLEM_MAX}` to the fields.
- [ ] **Step 6: Update `workspace-entry.tsx`** to call `enableTicketSync()` before rendering.
- [ ] **Step 7: Update `RecordsView.tsx`.**
  - Delete `SAMPLE_TICKETS` and its comment.
  - Add a fourth filter `{ key: "registered", label: "Registered" }`.
  - Fetch with `listTickets(activeFilter)` whenever `activeFilter` or `ticketsVersion` changes, and on `visibilitychange` to visible. Ignore stale responses with a request counter.
  - States: loading (`Loading…`), empty (`No tickets`), error (`Could not load tickets` plus a **Retry** button).
  - `onRemoved` filters the card out; `onUpdated` replaces it.
- [ ] **Step 8: Update `TicketCard.tsx`.**
  - View mode: the name, `formatDateTime(createdAt)`, and the problem (`white-space: pre-wrap`).
  - In the `registered` view, an extra line: `Registered {formatDateTime(registeredAt)}`.
  - Footer: `<label className="ticket-card__registered"><input type="checkbox" checked={!!ticket.registeredAt} /> Registered</label>`, `Edit`, `Delete`.
  - Toggling the checkbox calls `updateTicket(id, { registered })` and then `onRemoved(id)` (in every view, the toggled card leaves the current list).
  - `Edit` switches to an inline input plus textarea (same `maxLength`s), with Save (disabled while a trimmed field is empty or a request is in flight) → `updateTicket(id, {name, problem})` → `onUpdated`. Cancel restores the original text.
  - `Delete`: `if (!window.confirm("Delete this ticket permanently?")) return;` then `deleteTicket` → `onRemoved`.
  - Any `ApiError` with status 404: show "Already deleted on the other iPad", then `onRemoved` after 1.5 s. Any other error: show `"Action failed — please try again"` on the card and leave it unchanged.
  - Plain text rendering only.
- [ ] **Step 9: Add CSS** in the Records section of `index.css`: `.ticket-card__footer` (flex, space-between), a ≥24 px checkbox with a 44 px-tall touch target, `.ticket-card__btn` / `--danger` (danger uses `var(--status-red)`), `.ticket-card__edit-input`, `.ticket-card__error`, `.records-state`, `.ticket-form__error`. Reuse the existing custom properties only, plus `--warning-amber` from Task 6.
- [ ] **Step 10: Verify.** Run `bun test && bunx tsc --noEmit`. Expected: pass and clean. Then manual, with the dev DB up, `DATABASE_URL` in `.env` and `bun --hot index.ts`, in two windows on `/records`:
  - Create two tickets via `/ticket`. They appear in Today in **both** windows without a reload.
  - Edit one: the text updates in both.
  - Tick one: it leaves Today in both and appears first in Registered. Untick it there: it goes back.
  - Delete with Cancel does nothing. Delete with OK removes it from both.
  - Delete in window A, then press Edit → Save in window B: "Already deleted…" and the card goes.
  - Stop the DB container: the form shows the save error with the text kept, and the records page shows the Retry state. Start the DB again: Retry works.
- [ ] **Step 11: Commit**

```bash
git add src/ticketsApi.ts src/formatDate.ts tests/formatDate.test.ts src/TicketForm.tsx src/RecordsView.tsx src/TicketCard.tsx src/workspace-entry.tsx src/index.css
git commit -m "feat: real ticket form and records with edit, delete, registered tab and live sync"
```

---

### Task 8: nginx IP locks, docs, and full-stack verification

**Files:**
- Create: `nginx/snippets/proxy.conf`, `nginx/snippets/control-ips.conf`
- Modify: `nginx/default.conf`, `docker-compose.yml` (mount the snippets), `ARCHITECTURE.md`, `README.md`

**Interfaces:**
- Consumes: everything above.

- [ ] **Step 1: Write the nginx snippets.**
  - `proxy.conf`: `proxy_pass http://app:3000;`, `proxy_http_version 1.1;`, the five `proxy_set_header` lines and `proxy_read_timeout 3600s;` from the current file.
  - `control-ips.conf`: `allow 192.168.4.11;` and `allow 192.168.4.12;`.
  - Mount `./nginx/snippets:/etc/nginx/snippets:ro,z`.
- [ ] **Step 2: Rewrite `nginx/default.conf`.**
  - Keep the `map`.
  - `location = /`, `= /ticket`, `= /records` and the new `location /api/`: `include snippets/control-ips.conf; deny all; include snippets/proxy.conf;`.
  - `/api/` also gets `client_max_body_size 16k;`.
  - `location = /display`: `deny 192.168.4.11; deny 192.168.4.12; allow all; include snippets/proxy.conf;`.
  - `location /` (open): `include snippets/proxy.conf;`.
  - Keep a one-line comment per block explaining who may reach it.
- [ ] **Step 3: Full-stack check.** Run `podman compose up -d --build`, then `podman compose exec nginx nginx -t` (expected: `syntax is ok` / `test is successful`). From the Mac, which is not a control IP:
  - `curl -s -o /dev/null -w '%{http_code}' localhost/api/tickets?view=today` → `403`, and the same for `/`, `/ticket` and `/records`.
  - `localhost/display` → `200`.
  - Temporarily add the podman network gateway / the Mac's source IP to `control-ips.conf`, reload nginx, and confirm `/api/tickets?view=today` → `200`. Then **revert the file**.
  - `podman compose restart app`: the status sign reconnects by itself.
  - `podman compose down && podman compose up -d`: earlier tickets are still there.
- [ ] **Step 4: Update `ARCHITECTURE.md`.**
  - Add sections for the ticket pages, the DB container and least-privilege role, the `/api/tickets` contract (the spec's API table), the WS protocol (`set`/`ping`/`pong`/`subscribe`/`tickets-changed`) and connection health.
  - Add an nginx access table (who can reach `/`, `/ticket`, `/records`, `/api/`, `/display`, `/ws` and assets).
  - Add the env vars (`DATABASE_URL`, `APP_TIMEZONE`, `POSTGRES_PASSWORD`, `APP_DB_PASSWORD`, `TEST_DATABASE_URL`).
  - Add backup and wipe: `podman compose exec db pg_dump -U postgres proxydisplay > backup.sql`, and `podman compose down -v` erases all tickets.
  - Fix the stale statement that the status store is "shared by both pages" (it is now used by all four).
- [ ] **Step 5: Update `README.md`.**
  - **Install (online):** `cp .env.example .env`; fill both passwords with `openssl rand -hex 32`; `podman compose up -d --build`; `sudo systemctl enable --now podman-restart.service` (rootful) or `systemctl --user enable --now podman-restart.service` plus `loginctl enable-linger <user>` (rootless); for rootless, port 80 needs `sysctl net.ipv4.ip_unprivileged_port_start=80` (persist it in `/etc/sysctl.d/`).
  - **After going offline:** never run `--build`, `pull`, or `down -v`; use `podman compose up -d` / `restart` only. The clock-drift note: point the host at a local NTP source if the network has one.
  - **Dev:** the dev compose command and `bun --hot index.ts`.
  - **Tests:** create `proxydisplay_test` (as in Task 4 Step 6), set `TEST_DATABASE_URL`, `bun test`.
- [ ] **Step 6: Final check.** Run `bun test && bunx tsc --noEmit && git status`. Expected: everything passes, and no `.env` among the changes.
- [ ] **Step 7: Commit**

```bash
git add nginx/ docker-compose.yml ARCHITECTURE.md README.md
git commit -m "feat: lock /api and staff pages to both iPads; document podman offline deploy"
```
