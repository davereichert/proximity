# proxydisplay — how it works

An IT help-desk system with two parts:

1. **A status sign.** Staff tap OPEN or CLOSED on an iPad. A full-screen sign outside the office shows the current status to visitors, in English and German.
2. **A ticket log.** Staff write down walk-in visitors (name + problem) by hand. Later they copy each one into the organisation's real ticket system and tick it off as "registered".

Pages:

| Page | Who | What |
|---|---|---|
| `/` control | staff iPads | OPEN/CLOSED buttons, links to New Ticket and Records |
| `/ticket` | staff iPads | form: visitor name + problem → saved to Postgres |
| `/records` | staff iPads | ticket cards with Today / Yesterday / Week / Registered tabs; edit, delete, "Registered" checkbox |
| `/display` | everyone **except** the staff iPads | the visitor-facing sign |

The status lives in memory on the server and is pushed over a WebSocket. Tickets live in PostgreSQL and are read and written through a JSON API.

## Runtime & stack

- [Bun](https://bun.com) as server, bundler and dev server. There is no Node, Vite or Express (see `CLAUDE.md`).
- React 19, rendered per page via Bun's HTML imports (each HTML file pulls in its own `*-entry.tsx`).
- [Zustand](https://github.com/pmndrs/zustand) for client state (status, connection, ticket refresh signal).
- PostgreSQL 17 via Bun's built-in `Bun.sql` client. There is no ORM and no extra driver.
- Plain CSS (`src/index.css`).
- Podman + `podman compose` for deployment (app, db, nginx).

## Code map

```
index.ts                  entry: reads env, wires DB + routes, calls startServer()
src/server/app.ts         Bun.serve: pages, /ws protocol, status state, mounts API routes
src/server/ticketRoutes.ts  /api/tickets handlers (content type, size, validation, status codes)
src/server/validation.ts  pure input validation (ids, views, bodies)
src/server/ticketRepo.ts  the fixed SQL queries
src/server/db.ts          lazy Bun.sql client, connection-error detection, time zone
src/shared/tickets.ts     Ticket types + limits shared by server and browser
src/connection.ts         self-healing browser WebSocket
src/reconnectPolicy.ts    pure timing rules for connection.ts
src/store.ts              Zustand store on top of connection.ts
src/ticketsApi.ts         browser fetch wrappers for /api/tickets
src/ControlPanel.tsx, DisplayPanel.tsx, TicketForm.tsx, RecordsView.tsx, TicketCard.tsx
db/init/                  schema + least-privilege role (runs once on an empty volume)
nginx/                    reverse proxy + IP allowlists
tests/                    bun test suites
```

## Status sign

```
staff taps ─▶ ControlPanel ──WS {type:"set"}──▶ app.ts (currentStatus) ──WS {type:"status"}──▶ every page
```

- The server is the single source of truth. `currentStatus` is an in-memory variable, so **restarting the app resets the status to `closed`**.
- `setStatus()` in the store only *sends* `{type:"set"}`. The UI changes when the server echoes `{type:"status"}` back. Every tab is therefore exactly in sync with the server, not optimistically updated.
- On connect, the server immediately sends the current status, so a freshly (re)connected page catches up without waiting.
- `SupportStatus = "open" | "closed"` is declared in both `src/server/app.ts` and `src/store.ts`. If you add a status, update both.

**To change the emergency phone number**, edit `EMERGENCY_PHONE` at the top of `src/DisplayPanel.tsx`. **To change the wording**, edit the JSX in `DisplayPanel.tsx` directly; there's no i18n library.

### WebSocket protocol (`/ws`)

| Direction | Message | Meaning |
|---|---|---|
| client → server | `{type:"set", status:"open"\|"closed"}` | change the status (broadcast to everyone) |
| client → server | `{type:"ping"}` | heartbeat; answered to the sender only |
| client → server | `{type:"subscribe", topic:"tickets"}` | staff pages opt in to ticket-change signals (no other topic is accepted) |
| server → client | `{type:"status", status}` | current status (on connect and on every change) |
| server → client | `{type:"pong"}` | heartbeat reply |
| server → client | `{type:"tickets-changed"}` | some ticket changed; refetch from the API. **Carries no ticket data** |

`/ws` must stay open to every device (the display needs it), which is why ticket *content* never goes over it.

### Connection health (`src/connection.ts`)

iPads sleep. A sleeping iPad stops answering the server's keep-alive pings, the server drops its socket, and a socket that never reconnects silently swallows taps after wake-up. Every page therefore uses a self-healing connection:

- **Reconnects after any drop**, with backoff of 0.5 s, 1 s, 2 s and so on, capped at 10 s, forever.
- **Reconnects immediately on wake:** `visibilitychange` (to visible), `pageshow`, `focus`, `online`. If the socket still looks open on wake, it sends a ping at once to check.
- **Heartbeat:** while the page is visible, `{type:"ping"}` every 10 s. No reply within 5 s means the socket is dead (half-open sockets after sleep often never fire `close`), so it's replaced.
- **No silent taps:** while disconnected, the control page shows "Reconnecting…" and disables OPEN/CLOSED. The display shows a small grey dot in the corner and keeps the last status.
- **Last-resort reload:** after 2 minutes down, the page reloads once, but only if a `fetch` of its own URL succeeds. A blind reload while the server is unreachable would leave Safari on "can't open page", which never retries.

The timing values are in `src/reconnectPolicy.ts`.

## Tickets

### Database

- Container `db` (`postgres:17-alpine`), data in the named volume `pgdata`.
- **Port 5432 is not published.** Only `app` reaches it over the compose network. (`docker-compose.dev.yml` publishes it on `127.0.0.1` for local development only.)
- `db/init/01-schema.sql` creates the `tickets` table; `db/init/02-app-role.sh` creates the login `proxydisplay_app`. Both run **once**, when the volume is first created.
- The app connects as `proxydisplay_app`, which may only `SELECT/INSERT/UPDATE/DELETE` ticket rows. It cannot drop or alter tables or create objects. The `postgres` superuser is only for the init scripts and admin work.
- Schema changes later need a migration step (the init scripts won't re-run on an existing volume).

```
tickets(id bigint identity PK, name text 1..100, problem text 1..2000,
        created_at timestamptz, updated_at timestamptz, registered_at timestamptz NULL)
```

"Registered" means `registered_at IS NOT NULL`. Ticking sets it (keeping the first time if ticked twice), and unticking clears it. Registered tickets are never deleted by ticking; they just leave the normal lists.

### API (`/api/tickets`)

| Method & path | Body | Result |
|---|---|---|
| `GET /api/tickets?view=today\|yesterday\|week\|registered` | none | `200 {tickets}` |
| `POST /api/tickets` | `{name, problem}` | `201 {ticket}` |
| `PATCH /api/tickets/:id` | any non-empty subset of `{name, problem, registered}` | `200 {ticket}` or `404` |
| `DELETE /api/tickets/:id` | none | `204` or `404` |

`Ticket = {id: string, name, problem, createdAt, updatedAt, registeredAt: string|null}`, with ISO timestamps.

Views use calendar days in `APP_TIMEZONE` (default `Europe/Zurich`), computed in SQL. The client never sends date ranges.

- `today` / `yesterday` / `week` (last 7 days including today): unregistered only, newest first, max 500.
- `registered`: the 10 most recently registered.

Errors are `{error: "<short message>"}`: `400` bad input, `404` unknown id, `413` body > 16 KB, `415` not JSON, `503` database unreachable or not configured, `500` anything else. Database error details are logged on the server only.

After every successful write, the server publishes `{type:"tickets-changed"}`. The records page then refetches, so the two iPads stay in sync. It also refetches when it becomes visible and after a reconnect.

### Query-injection and input safety

- Every query uses the `Bun.sql` tagged template (`` sql`... ${value}` ``), so values are sent as bound parameters and never spliced into SQL. **Never use `sql.unsafe` with request data.**
- `view` is checked against a fixed list. `:id` must match `^[1-9][0-9]{0,18}$`.
- Bodies must be `application/json` objects of at most 16 KB, with only the known keys and the right types (`{"name": {"$gt": ""}}` is rejected). Text is trimmed and CRLF is normalised. Length is counted in Unicode code points (matching the DB `CHECK`). Control characters other than newline and tab are rejected.
- The restricted DB role limits the damage even if a query bug slipped through.
- No CORS headers, so other origins can't read or write the API from a browser.
- Ticket text is rendered as React text only (no `dangerouslySetInnerHTML`).

If the database is down, the ticket pages show an error and keep what was typed, while the status sign keeps working.

## nginx access rules

The staff iPads are `192.168.4.11` and `192.168.4.12` (`nginx/snippets/control-ips.conf`). Shared proxy settings are in `nginx/snippets/proxy.conf`.

| Path | Staff iPads | Everyone else |
|---|---|---|
| `/`, `/ticket`, `/records` | ✅ | ❌ 403 |
| `/api/` | ✅ | ❌ 403 |
| `/display` | ❌ 403 | ✅ |
| `/ws`, JS/CSS bundles | ✅ | ✅ |

To add or change a staff iPad, edit `control-ips.conf` **and** the two `deny` lines in the `/display` block of `nginx/default.conf`, then run `podman compose restart nginx`.

## Configuration

| Variable | Where | Purpose |
|---|---|---|
| `POSTGRES_PASSWORD` | `.env` | Postgres superuser password (init/admin only) |
| `APP_DB_PASSWORD` | `.env` | password of the app's restricted DB login |
| `DATABASE_URL` | set by compose for `app`; in `.env` for local dev | app's DB connection |
| `APP_TIMEZONE` | compose (`Europe/Zurich`) | time zone for Today/Yesterday/Week |
| `TEST_DATABASE_URL` | `.env` (dev) | DB for integration tests; name must end in `_test` |
| `PORT`, `NODE_ENV` | env | server port (3000); `production` disables Bun dev mode |

`.env` is git-ignored and excluded from the image (`.dockerignore`). Generate passwords with `openssl rand -hex 32`. Hex keeps them URL-safe, which matters because they go inside `DATABASE_URL`.

## Backup and wipe

```bash
podman compose exec db pg_dump -U postgres proxydisplay > backup-$(date +%F).sql   # backup
podman compose exec -T db psql -U postgres proxydisplay < backup.sql               # restore into an empty table
podman compose down -v                                                             # ⚠ deletes ALL tickets (removes the volume)
```

## Offline operation

The finished system runs on a private network with no internet. It is built and installed while online, then disconnected.

- No page loads anything from outside (no CDN, web fonts or remote images). Keep it that way.
- Images are pinned (`docker.io/oven/bun:1.4.5`, `docker.io/library/postgres:17-alpine`, `docker.io/library/nginx:1.27-alpine`), so the cached images keep running.
- **Once offline, never run `podman compose up --build`, `podman compose pull`, or `down -v`.** Use `podman compose up -d` / `restart` only.
- Without an internet time source, the server clock can drift, which shifts the Today/Yesterday boundaries. Point the host at a local NTP server if the network has one.
