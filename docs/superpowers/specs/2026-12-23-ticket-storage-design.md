# Ticket storage with PostgreSQL (persistence round)

**Date:** 2026-12-23
**Status:** Approved for implementation
**Follows:** [2026-09-25-support-tickets-design.md](2026-09-25-support-tickets-design.md) (the UI-only round)

## Intent

Help-desk staff log walk-in visitors by hand on `/ticket` (name + problem). Later they copy each one into the organisation's real ticket system. Today nothing is saved: the form only shows a confirmation and `/records` shows hardcoded `SAMPLE_TICKETS`.

This round makes tickets real:

- Submitting `/ticket` saves the ticket to a PostgreSQL database running in its own Docker container.
- `/records` lists real tickets, and Today / Yesterday / Week actually filter.
- Each card can be **edited**, **deleted**, or **ticked "registered"**. Ticking means "this is now in the real ticket system". The card leaves the normal lists but stays in the database.
- A fourth **Registered** tab shows the 10 most recently ticked tickets, so a mis-tap can be undone.

The user asked for the **safe variant** throughout. Query injection in particular must be handled, and where security and convenience conflict, choose security.

This round also fixes a live bug and covers two deployment facts the user raised:

- **Two control iPads**, `192.168.4.11` and `192.168.4.12`, both use the control, ticket and records pages.
- **The finished system runs on a private network with no internet.** It is built and installed while online, then disconnected.
- **Bug:** when one iPad sleeps and the status is changed on the other, the sleeping iPad's control page stops working until reloaded. The cause is that `src/store.ts` opens the WebSocket once and never reconnects. Sleep makes the server drop the socket, and afterwards `socket.send` on the closed socket is silently discarded by the browser.

## Goals

- Persist tickets across app restarts, container rebuilds and host reboots.
- Create, list (by view), edit, delete, tick and untick tickets from the staff pages.
- No query injection, whatever the input.
- Ticket data (visitor names and problems) can only be reached from the two control iPads' IPs, the same as the staff pages.
- The visitor-facing status sign (`/`, `/display`, `/ws`) keeps working even if the database is down.
- Every page recovers on its own after an iPad sleeps, Wi-Fi drops, or the server restarts. No manual reload is needed.
- Changes made on one iPad's records page show up on the other without a reload.
- Nothing needs the internet at runtime.

## Non-goals

- No integration with the real ticket system. "Registered" is only a checkbox.
- No user accounts or login. Access control stays IP-based, as today.
- No conflict handling for concurrent edits (last write wins). If a ticket was deleted on the other iPad, an action on it gets `404` and the card is removed, with a short "already deleted" note.
- No search, paging, or export. Registered tickets older than the newest 10 stay in the database but have no UI.
- No changes to the status sign behaviour or the `/display` page.

## Anti-goals (would count as failure even if it "works")

- Any SQL built by string concatenation, or any use of `sql.unsafe`, with user-supplied values.
- Ticket data readable or editable from devices other than `192.168.4.11` / `192.168.4.12`.
- Ticket content (names, problems) sent over the open `/ws` socket.
- A page that silently ignores taps because its connection is dead.
- Anything (CDN, web font, image pull at startup) that breaks once the network is offline.
- The Postgres port reachable from the network.
- Database credentials committed to git or baked into the Docker image.
- The status sign going blank or erroring because Postgres is slow or down.

## Constraints

- House rules (`CLAUDE.md`): Bun runtime, `Bun.serve()` routes, **`Bun.sql` for Postgres** (no `pg` / `postgres.js` / ORM), `bun test`, Bun loads `.env` automatically.
- Existing stack: React 19, plain CSS in `src/index.css` using the existing custom properties, no router library.
- Deployment: `docker-compose.yml` runs `app` + `nginx`. nginx is the only published service (port 80).
- The target machine has internet during build and install (`docker compose up --build` pulls images and runs `bun install`). After that it is permanently offline. A later `--build` or `pull` would fail offline; normal `up`/restart and reboots use the locally cached images.
- Bun version in use: 1.4.5.
- Container runtime is **Podman** (`podman compose`), on the dev Mac and, assumed, the offline server. Use fully-qualified image names (`docker.io/...`). Podman only restarts containers after a host reboot if `podman-restart.service` is enabled; the README must say so. Rootless Podman needs `net.ipv4.ip_unprivileged_port_start=80` (or rootful) to publish port 80. Bind mounts get the `:z` SELinux label.

## Approaches considered

1. **JSON API on `Bun.serve` routes, called with `fetch` from React** (chosen). This is the standard Bun pattern, and it sits naturally behind an nginx `location /api/` IP lock. Each endpoint is small and easy to validate.
2. **Ticket commands over the existing `/ws` WebSocket** (rejected). `/ws` must stay open to every device because the display page needs it, so ticket commands there would bypass the IP lock. It also mixes visitor and staff concerns on one channel.
3. **A separate backend service or an ORM** (rejected). This is extra moving parts for one table, and `Bun.sql` already gives parameterised queries.

The user also first considered MongoDB, then chose PostgreSQL in a new container.

## Decisions

### Database container

- A new `db` service in `docker-compose.yml` using the official `postgres:17-alpine` image.
- Data lives in a named volume (`pgdata`), so it survives `docker compose down` and rebuilds. Only `docker compose down -v` wipes it.
- **Port 5432 is not published in production.** Only `app` reaches it, over the compose network. For local development, a `docker-compose.override.yml` (dev only; see "Local development") publishes it on `127.0.0.1:5432` only, never `0.0.0.0`.
- Healthcheck with `pg_isready`. `app` gets `depends_on: db: condition: service_healthy`.
- `restart: unless-stopped`, matching the other services.

### Least-privilege database role

- The image's `POSTGRES_USER` (the owner/superuser) is used **only** by the init script. The app never connects with it.
- An init script (`db/init/01-init.sh`, mounted into `/docker-entrypoint-initdb.d/`) runs once, on an empty volume. It:
  1. creates the `tickets` table (schema below),
  2. creates a login role `proxydisplay_app` with the password from `APP_DB_PASSWORD`,
  3. grants it only `CONNECT` on the database, `USAGE` on the schema, `SELECT, INSERT, UPDATE, DELETE` on `tickets`, and `USAGE, SELECT` on the table's id sequence.
- Even if a query flaw slipped through, the app role cannot drop tables, create objects or read other databases.
- Because the schema lives in the init script, the app does **not** create tables at startup. (Earlier in the conversation I said the table would be created when the server starts. This replaces that with the safer option.) Future schema changes need a migration step, which is out of scope here.

### Secrets

- A git-ignored `.env` file at the repo root holds `POSTGRES_PASSWORD` (owner) and `APP_DB_PASSWORD` (app role). `docker compose` reads it automatically.
- Commit a `.env.example` with placeholder values and a comment on generating strong passwords (e.g. `openssl rand -base64 32`).
- `app` gets `DATABASE_URL=postgres://proxydisplay_app:${APP_DB_PASSWORD}@db:5432/proxydisplay` through compose `environment`.
- **Add `.env` and `.env.*` (except `.env.example`) to `.dockerignore`.** Today `COPY . .` in the `Dockerfile` would bake a local `.env` into the image.

### Schema

```sql
CREATE TABLE tickets (
  id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name          TEXT        NOT NULL CHECK (char_length(name) BETWEEN 1 AND 100),
  problem       TEXT        NOT NULL CHECK (char_length(problem) BETWEEN 1 AND 2000),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  registered_at TIMESTAMPTZ NULL
);
CREATE INDEX tickets_open_created_idx ON tickets (created_at DESC) WHERE registered_at IS NULL;
CREATE INDEX tickets_registered_idx   ON tickets (registered_at DESC) WHERE registered_at IS NOT NULL;
```

- "Registered" means `registered_at IS NOT NULL`. Ticking sets it to `now()`; unticking sets it back to `NULL`.
- The length `CHECK`s back up the app-side validation (defence in depth).

### API

All routes are under `/api/tickets` and registered in `index.ts` `routes`. They exchange JSON only.

| Method & path | Body | Result |
|---|---|---|
| `GET /api/tickets?view=today\|yesterday\|week\|registered` | none | `200` `{ tickets: Ticket[] }` |
| `POST /api/tickets` | `{ name, problem }` | `201` `{ ticket }` |
| `PATCH /api/tickets/:id` | any non-empty subset of `{ name, problem, registered }` | `200` `{ ticket }` |
| `DELETE /api/tickets/:id` | none | `204` |

`Ticket` as sent to the client: `{ id: string, name, problem, createdAt, updatedAt, registeredAt: string | null }`. Timestamps are ISO 8601. The id is sent as a string because Postgres `BIGINT` can exceed JS safe integers.

**Views** (time zone = `APP_TIMEZONE`, default `Europe/Zurich`; see below):

- `today`: unregistered, `created_at` on or after the start of today, newest first.
- `yesterday`: unregistered, `created_at` within yesterday's calendar day, newest first.
- `week`: unregistered, `created_at` on or after the start of the day 6 days ago (the last 7 days including today), newest first.
- `registered`: `registered_at IS NOT NULL`, ordered by `registered_at DESC`, `LIMIT 10`.

Day boundaries are computed **in SQL**, with the time zone passed as a bound parameter, e.g. `date_trunc('day', now() AT TIME ZONE ${tz}) AT TIME ZONE ${tz}`. The server never trusts a client-supplied time range. The user agreed to "calendar days in local time". The iPad is the only client and sits in the same place as the server, so a server-side configured zone gives the same result without accepting dates from the client.

### Query injection and input safety

- **Every query uses the `Bun.sql` tagged template** (`` sql`... ${value}` ``), so values are always sent as bound parameters. `sql.unsafe` is never used. Identifiers (table and column names) are literals in the query text, never built from input.
- The `view` parameter is matched against a fixed allowlist and mapped to one of four hard-coded queries. Anything else returns `400`.
- `:id` must match `^[1-9][0-9]{0,18}$`, or the request is `400`. It is passed to SQL as a string parameter and compared against `BIGINT`.
- Body validation (in a pure, unit-tested module):
  - `Content-Type` must be `application/json`, or `415`. This also blocks plain HTML-form cross-site POSTs.
  - Body size at most 16 KB (check `Content-Length`, then the actual length), or `413`.
  - Must parse as a JSON **object**: not an array, not null.
  - **Unknown keys are rejected** (`400`), as is a key with the wrong type. `name` and `problem` must be strings and `registered` must be a boolean. No objects, arrays or numbers are coerced.
  - `name` and `problem` are trimmed, must be non-empty after trimming, and must be at most 100 / 2000 characters. Control characters other than newline and tab are rejected.
  - `PATCH` with no recognised fields is `400`.
- `PATCH` builds its `SET` clause only from validated keys, in fixed code paths. Dynamic column names never come from the request. Every successful `PATCH` also sets `updated_at = now()`.
- No CORS headers are sent, so browsers refuse cross-origin reads and preflighted writes (`PATCH`/`DELETE`/JSON `POST`).
- Rendering uses React text nodes only, with no `dangerouslySetInnerHTML`, so stored text cannot inject HTML or script into the records page.

### Errors and database outages

- Error responses are `{ error: "<short message>" }` with the right status code: `400`, `404` (unknown id), `413`, `415`, `503` (database unreachable), `500`.
- Database error details (SQL, constraint names, stack traces) are **logged on the server only**, never returned to the client.
- The `sql` client is created lazily. If Postgres is down, ticket endpoints return `503` while `/`, `/display` and `/ws` keep working. The server must start even when the database is unreachable (e.g. local dev without Postgres).
- `DATABASE_URL` missing: ticket endpoints return `503` with a server log line explaining why. No crash.

### nginx

- Control IPs are `192.168.4.11` and `192.168.4.12`. Every existing `allow 192.168.4.12;` (on `/`, `/ticket`, `/records`) gains `allow 192.168.4.11;`. `/display` denies both.
- Add a `location /api/` block allowing the same two IPs (`deny all` otherwise), proxying to `app:3000`, with the same proxy headers as the other blocks.
- Builder's call: factor the repeated proxy headers into an `include` snippet, so the IP list and headers aren't copied five times.
- Optional hardening (builder's call): `client_max_body_size 16k;` in the `/api/` block.

### Connection health (fixes the sleep bug)

Rewrite the WebSocket handling in `src/store.ts` (used by both the control and display pages) as a self-healing connection:

- **Reconnect on close or error**, with backoff of 0.5 s, 1 s, 2 s and so on, capped at 10 s, retrying forever.
- **Wake detection:** on `visibilitychange` (becoming visible), `pageshow`, `focus` and `online`, check the socket at once. If it isn't open, reconnect immediately, skipping the backoff wait.
- **Heartbeat:** while visible, the client sends `{type:"ping"}` every 10 s and the server answers `{type:"pong"}`. No message from the server within 5 s of a ping means the socket is dead (half-open sockets after sleep often never fire `close`), so force-close it and reconnect.
- **Resync:** on every (re)connect, the server already sends the current status (`open` handler), so the page catches up with changes made while it slept. No extra code is needed.
- **No silent taps:** `connected` (already in the store) drives the UI. While disconnected, the control page shows a "Reconnecting…" banner and disables OPEN/CLOSED, so a tap never vanishes. `setStatus` only sends when the socket is `OPEN`.
- **Display page:** the same store, so the kiosk self-heals too. It shows the last known status plus a small, unobtrusive "reconnecting" marker (builder's call on the look). The sign must never go blank.
- **Why not reload the page:** a reload while the server is briefly unreachable leaves Safari on "can't open page", which never retries, so the device would be stuck. Reconnecting keeps retrying. As a last-resort backstop, if the socket has failed to reconnect for 2 minutes **and** a `fetch` of `/` succeeds (so the server is back), do one `location.reload()`. Reload only when the server is known to be reachable.
- Server side: the `message` handler accepts `{type:"ping"}` and replies to the sender only. Keep Bun's built-in WebSocket pings and idle timeout as they are.

### Live sync of records between the two iPads

- After any successful ticket `POST`/`PATCH`/`DELETE`, the server publishes `{type:"tickets-changed"}` on a new `tickets` WebSocket topic. **The message contains no ticket data**, so it is safe on the open `/ws`.
- Only staff pages subscribe. They send `{type:"subscribe", topic:"tickets"}` after connecting. The server accepts only that fixed topic name.
- `RecordsView` refetches the current tab when it receives `tickets-changed`, when the page becomes visible, and after a reconnect. The data itself always comes from the IP-locked `/api/tickets`.
- The records and ticket pages therefore also use the self-healing connection. Factor the socket logic so they can use it without pulling in status UI (builder's call on the exact split).

### Offline operation

- No external resources in any page: no CDN, web fonts, or remote images. Everything is bundled by Bun from the repo. (This is true today; keep it.)
- All three images (`oven/bun`, `postgres:17-alpine`, `nginx:alpine`) are pinned to specific tags in compose and the `Dockerfile`, so the cached images are the ones that keep running.
- `restart: unless-stopped` on all services, so a host reboot brings everything back without the network.
- Postgres ships its own time zone data, so `Europe/Zurich` works offline.
- Document in `ARCHITECTURE.md`/`README.md`: build while online, then never run `--build`/`pull` offline. Without an internet time source the server clock can drift, which shifts the Today/Yesterday boundaries; recommend a local NTP source if the network has one.

### Frontend

**`/ticket` (`TicketForm.tsx`)**
- Submit sends `POST /api/tickets`. The button shows a busy state and is disabled while the request is in flight, which prevents double submits.
- On success: the existing "Ticket noted for {name}" confirmation, then a redirect to `/` after ~1.5 s (unchanged).
- On failure: an inline error message ("Could not save the ticket — please try again"). The typed text is kept so nothing is lost.

**`/records` (`RecordsView.tsx`, `TicketCard.tsx`)**
- Tabs: **Today** (default) · **Yesterday** · **Week** · **Registered**, using the existing `.records-filter-btn` styling.
- Switching tabs fetches `GET /api/tickets?view=…`. Show a loading state, an empty state ("No tickets"), and an error state with a Retry button.
- Delete `SAMPLE_TICKETS`.
- Each card shows the name, created date and time (local format, e.g. `23.12.2026 14:32`), the problem (whitespace preserved), and:
  - a **"Registered" checkbox**, large and touch-friendly. Ticking sends `PATCH { registered: true }` and removes the card from the current list. In the Registered tab the box is ticked, and unticking sends `PATCH { registered: false }` and removes the card from that tab.
  - an **Edit** button. The card switches in place to a name input and problem textarea with Save / Cancel. Save sends `PATCH { name, problem }` with the same validation rules as the form, and Save is disabled while either field is empty.
  - a **Delete** button. It asks first with `window.confirm("Delete this ticket permanently?")`, then sends `DELETE`. On success the card is removed.
- In the Registered tab, cards also show "Registered {date time}".
- Any failed action shows a short error on that card and leaves it as it was.

Card layout sketch:

```
┌─────────────────────────────────────┐
│ Jane Doe              23.12.2026 14:32│
│ Printer won't connect to WiFi.        │
│                                       │
│ [☐ Registered]        [Edit] [Delete] │
└─────────────────────────────────────┘
```

### Time zone config

- `APP_TIMEZONE` env var, default `Europe/Zurich` (the emergency number on the sign is Swiss). It is validated at startup against `Intl.supportedValuesOf("timeZone")`. If invalid, log it and fall back to the default.

### Local development

- `docker compose up db` (with the dev override publishing `127.0.0.1:5432`) plus `bun run dev`, with `DATABASE_URL=postgres://proxydisplay_app:<pw>@localhost:5432/proxydisplay` in `.env`.
- Document this in `ARCHITECTURE.md` and `README.md`.

### Tests (`bun test`)

- **Unit tests** for the validation module: valid input; trimming; empty and whitespace-only; too long; wrong types (`{"name": {"$gt": ""}}`, numbers, arrays, null); unknown keys; non-object bodies; control characters; bad ids (`"1; DROP TABLE"`, `"0"`, `"-1"`, `"1e3"`, overlong); bad views.
- **Integration tests** against a real Postgres (skipped with a clear message when `TEST_DATABASE_URL` isn't set). They cover:
  - create, list per view, edit, tick and untick, delete, and 404 on an unknown id;
  - SQL-injection payloads in `name` / `problem` / `id` / `view`: the payload is stored verbatim as text or rejected, and the table is intact afterwards;
  - that the Registered view returns at most 10, newest-registered first.
- **Server WebSocket tests:** `ping` gets a `pong` sent only to the sender; `subscribe` with `tickets` works and any other topic is ignored; a ticket change publishes `tickets-changed` with no ticket fields; a malformed message changes nothing.
- **Reconnect logic:** put the backoff and heartbeat decisions in a small pure module (next delay; "is this socket dead?") and unit-test that. Verify the real browser behaviour by hand: stop and start the app container while both pages are open, and put an iPad to sleep, then confirm the status syncs on wake.
- No frontend test framework is added this round.

### Docs

- Update `ARCHITECTURE.md`. Cover the ticket pages (currently missing), the DB container, the API, the nginx IP rules (`/`, `/ticket`, `/records`, `/api/` locked; `/display` blocked for the control IP; `/ws` and assets open), env vars, and how to back up and wipe the volume.
- Update `README.md` with the setup steps (`cp .env.example .env`, set passwords, `docker compose up --build`).

## Left to the builder

- File layout for server code (e.g. `src/server/db.ts`, `src/server/tickets.ts`, `src/server/validation.ts`) and the shared `Ticket` type location.
- Exact CSS for the new card controls, using the existing custom properties and staying close to the current dark-page / white-card look.
- Exact error message wording and the date/time format helper.
- Whether `client_max_body_size` is added in nginx.

## Calls I made (for the user to check)

1. Postgres runs as `postgres:17-alpine`, with the port unpublished in production and loopback-only in dev.
2. The app connects with a restricted role rather than the superuser, and the table is created by a DB init script instead of at app startup.
3. "Today / Yesterday / Week" are computed on the server in `Europe/Zurich` time (configurable) rather than trusting dates sent by the iPad.
4. Limits: name 100 chars, problem 2000 chars, request body 16 KB.
5. Edit is inline on the card. Delete asks "are you sure" via the browser's confirm dialog.
6. Unticking is available in the Registered tab. Registered tickets older than the latest 10 have no UI.
7. `.env` is added to `.dockerignore` (fixes an existing leak risk).
8. The sleep bug is fixed by reconnecting the socket rather than reloading the page. One guarded reload is kept as a last resort, only after 2 min of failure and only once the server answers again.
9. Heartbeat every 10 s with a 5 s timeout. Backoff is capped at 10 s.
10. While disconnected, the OPEN/CLOSED buttons are disabled behind a "Reconnecting…" banner.
11. The two iPads stay in sync via a data-free `tickets-changed` WebSocket signal plus a refetch from the locked API.
12. Docker image tags are pinned so the offline machine keeps running exactly what was built.
