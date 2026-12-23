# proxydisplay — IT help-desk sign & ticket log

An IT help-desk system running on a Raspberry Pi in a **private network with no internet**:

1. **Status sign.** Staff tap OPEN or CLOSED on an iPad, and a screen outside the office shows visitors whether IT support is available (English + German).
2. **Ticket log.** Staff note walk-in visitors (name + problem) on the iPad. Later they copy each one into the organisation's real ticket system and tick it off as **registered**.

Everything runs in three containers (nginx, app, Postgres) and is reached at `http://<pi-ip>/`.

**Contents:**
1. [At a glance](#1-at-a-glance)
2. [Install on the Pi](#2-install-on-the-pi)
3. [Daily operation & maintenance](#3-daily-operation--maintenance)
4. [Troubleshooting](#4-troubleshooting)
5. [How it works](#5-how-it-works)
6. [Security](#6-security)
7. [Configuration reference](#7-configuration-reference)
8. [Local development & tests](#8-local-development--tests)

---

## 1. At a glance

**Staff iPads:** `192.168.4.11` and `192.168.4.12`. Everything goes through nginx on **port 80**.

### Pages

| URL | What | Who can open it |
|---|---|---|
| `/` | Control console: big OPEN / CLOSED buttons, links to New Ticket and Records | Staff iPads only |
| `/ticket` | New ticket form (name + problem) | Staff iPads only |
| `/records` | Ticket cards with tabs **Today · Yesterday · Week · Registered** | Staff iPads only |
| `/display` | Visitor sign (English + German, emergency number when closed) | Everyone **except** staff iPads |

### Ticket cards (`/records`)

- **Round circle, top-right:** tap to mark the ticket as registered in the real ticket system. It turns green with a check, and the card leaves the list. **The ticket stays in the database.**
- **Registered tab:** shows the last 10 registered tickets. Tap the green circle to undo.
- **Edit:** change the name or problem directly on the card (Save / Cancel).
- **Delete:** asks "are you sure?", then removes the ticket for good.
- **Left edge:** blue for open tickets, green for registered.
- A change on one iPad appears on the other automatically.

### Ticket API

Staff iPads only. JSON in, JSON out.

| Method | URL | Send | Get back |
|---|---|---|---|
| GET | `/api/tickets?view=today` | — | `200 {tickets}` today's open tickets |
| GET | `/api/tickets?view=yesterday` | — | `200 {tickets}` yesterday's open tickets |
| GET | `/api/tickets?view=week` | — | `200 {tickets}` open tickets, last 7 days incl. today |
| GET | `/api/tickets?view=registered` | — | `200 {tickets}` the 10 most recently registered |
| POST | `/api/tickets` | `{"name", "problem"}` | `201 {ticket}` |
| PATCH | `/api/tickets/:id` | any of `{"name", "problem", "registered": true/false}` | `200 {ticket}` |
| DELETE | `/api/tickets/:id` | — | `204` |

A ticket looks like: `{"id": "7", "name": "…", "problem": "…", "createdAt": "2026-12-23T13:32:00.000Z", "updatedAt": "…", "registeredAt": null}`

Errors are `{"error": "…"}`:

| Code | Meaning |
|---|---|
| `400` | bad input (wrong field, wrong type, too long, bad id/view) |
| `403` | not a staff iPad (from nginx) |
| `404` | ticket doesn't exist (e.g. deleted on the other iPad) |
| `413` | body over 16 KB |
| `415` | not JSON |
| `503` | database down |
| `500` | unexpected error (details only in the app log) |

### WebSocket `/ws`

Open to every device. It carries **no ticket data**.

| Message | Direction | Meaning |
|---|---|---|
| `{"type":"set","status":"open"}` | page → server | change the sign (`open` / `closed`) |
| `{"type":"status","status":"open"}` | server → all pages | current status (on connect and on every change) |
| `{"type":"ping"}` → `{"type":"pong"}` | page ↔ server | heartbeat, every 10 s |
| `{"type":"subscribe","topic":"tickets"}` | staff page → server | get ticket-change signals |
| `{"type":"tickets-changed"}` | server → staff pages | "refetch the list" (no content) |

### Rules

- Name: 1–100 characters. Problem: 1–2000 characters. Leading and trailing spaces are trimmed.
- Days are calendar days in **Europe/Zurich** time.
- The sign status lives in memory, so it resets to **CLOSED** when the app restarts.
- Pages reconnect by themselves after iPad sleep, Wi-Fi drops or a server restart. While disconnected, the console shows **"Reconnecting…"** and disables OPEN/CLOSED.

### Containers

| Container | Image | Port |
|---|---|---|
| `it-support-nginx` | `nginx:1.27-alpine` | **80** (the only published port) |
| `it-support-app` | `oven/bun:1.4.5` | 3000, internal only |
| `it-support-db` | `postgres:17-alpine` | 5432, internal only; data in volume `pgdata` |

---

## 2. Install on the Pi

Do all of this **while the Pi still has internet**. Afterwards it can go offline for good.

### Before you start

- **64-bit OS required.** `uname -m` must print `aarch64`. Bun has no 32-bit ARM build.
- **Fixed IP for the Pi** in the private network, so the iPads and the display always find it.
- **Fixed IPs for the iPads:** `192.168.4.11` and `192.168.4.12`, set by hand or reserved in the router's DHCP. All access rules depend on them.
- **A correct clock.** Most Pis have no battery-backed clock. Offline, the time can be wrong after every reboot, which breaks ticket dates and the Today/Yesterday tabs. Use one of:
  - a Pi 5 with its RTC battery
  - an RTC add-on board
  - a time server (NTP) inside the private network

### Steps (Docker)

```bash
# 1. Install Docker + the compose plugin (official script; the distro's docker.io often lacks `docker compose`)
curl -fsSL https://get.docker.com | sudo sh
sudo systemctl enable --now docker
docker compose version            # must print v2.x

# 2. Get the code
git clone https://github.com/davereichert/proximity.git
cd proximity

# 3. Create the secrets file with two fresh random passwords
cp .env.example .env
sed -i "s/^POSTGRES_PASSWORD=.*/POSTGRES_PASSWORD=$(openssl rand -hex 32)/" .env
sed -i "s/^APP_DB_PASSWORD=.*/APP_DB_PASSWORD=$(openssl rand -hex 32)/" .env

# 4. Build and start (downloads images, takes a few minutes on a Pi)
sudo docker compose up -d --build
sudo docker ps                    # it-support-db, it-support-app, it-support-nginx all "Up"

# 5. Reboot test: everything must come back on its own
sudo reboot
sudo docker ps
date                              # check the clock is right
```

**6. Check from the devices:**
- On an iPad: `http://<pi-ip>/` shows the console, and New Ticket and Records work.
- On the display screen: `http://<pi-ip>/display` shows the sign.
- From any other device, `/` gives **403 Forbidden**. That's correct.

**7. Go offline.** Unplug the internet; nothing needs it any more.

> **`.env` is never in git** (it holds the database passwords). Create it fresh on every machine and don't copy it around. If you lose it, the database can't be opened with new passwords; see "Reset everything" below.

### Using Podman instead of Docker

The same files work with Podman (`podman compose` / `podman-compose`). Differences:

- Run as root (`sudo`), or for rootless allow port 80: `echo 'net.ipv4.ip_unprivileged_port_start=80' | sudo tee /etc/sysctl.d/90-unprivileged-port.conf && sudo sysctl --system`.
- Restart on boot needs `sudo systemctl enable --now podman-restart.service` (rootless: `systemctl --user enable --now podman-restart.service` + `loginctl enable-linger "$USER"`). Older Podman versions only restart `restart: always` containers, so do the reboot test.
- `podman-compose` from older distro packages may be outdated. `pip install podman-compose` gets a current one.

---

## 3. Daily operation & maintenance

All commands are run in the `proximity` folder. With Podman, replace `docker` with `podman`.

| Task | Command |
|---|---|
| Start / ensure running | `sudo docker compose up -d` |
| Restart everything | `sudo docker compose restart` |
| Restart one part | `sudo docker compose restart app` (or `nginx`, `db`) |
| Stop (keeps tickets) | `sudo docker compose down` |
| Status | `sudo docker ps` |
| App log | `sudo docker compose logs --tail 100 app` |
| nginx log (shows who was refused) | `sudo docker compose logs --tail 100 nginx` |

### Never do this once offline

- `docker compose up --build` or `docker compose pull`. Both need the internet.
- `docker compose down -v`. The `-v` **deletes all tickets**.

### Backup and restore

```bash
# backup (store the file somewhere off the Pi, e.g. a USB stick)
sudo docker compose exec -T db pg_dump -U postgres --data-only proxydisplay > backup-$(date +%F).sql

# restore into a fresh, empty installation
sudo docker compose exec -T db psql -U postgres -d proxydisplay -c "TRUNCATE tickets"
sudo docker compose exec -T db psql -U postgres -d proxydisplay < backup-2026-12-23.sql
```

### Look at the tickets directly

```bash
sudo docker compose exec db psql -U postgres -d proxydisplay \
  -c "SELECT id, name, created_at, registered_at FROM tickets ORDER BY id DESC LIMIT 20;"
```

### Updating the code

Do this while the Pi has internet:

```bash
git pull
sudo docker compose up -d --build
```

Tickets are kept, because they live in the `pgdata` volume, not in the containers.

### Common changes

| Change | Where | Then |
|---|---|---|
| Add / change a staff iPad IP | `nginx/snippets/control-ips.conf` **and** the two `deny` lines in the `/display` block of `nginx/default.conf` | `sudo docker compose restart nginx` |
| Emergency phone number on the sign | `EMERGENCY_PHONE` at the top of `src/DisplayPanel.tsx` | rebuild (online) |
| Sign wording (EN/DE) | JSX in `src/DisplayPanel.tsx` | rebuild (online) |
| Time zone for Today/Yesterday | `APP_TIMEZONE` in `docker-compose.yml` | `sudo docker compose up -d` |

### Reset everything (deletes all tickets)

```bash
sudo docker compose down -v        # removes the database volume
# optionally create a new .env with new passwords (see install step 3)
sudo docker compose up -d
```

The database setup scripts (`db/init/`) only run when the volume is empty, which is also the only time new passwords from `.env` take effect.

---

## 4. Troubleshooting

| Symptom | Likely cause / fix |
|---|---|
| iPad gets **403 Forbidden** on `/` | The iPad doesn't have `192.168.4.11` / `.12`. Check its Wi-Fi IP settings. The nginx log shows the refused address. |
| Display screen gets **403** | The display device has one of the staff IPs. Give it a different one. |
| Console shows **"Reconnecting…"** for a long time | The app or Pi is down, or the iPad lost Wi-Fi. Check `sudo docker ps`. The page recovers by itself once the server is back; after 2 minutes down it reloads itself once the server answers. |
| Records shows **"Could not load tickets"**, or the form says it couldn't save | The database is down: `sudo docker compose logs db`, then `sudo docker compose up -d`. The status sign keeps working meanwhile. |
| Card says **"Already deleted on the other iPad"** | Someone deleted it on the other iPad. The card disappears by itself. |
| Tickets in the wrong day / wrong times | The Pi clock is wrong (no internet time). Check `date`, and see "A correct clock" above. |
| Containers not running after a reboot | Docker: `sudo systemctl enable --now docker`. Podman: enable `podman-restart.service` (see section 2). |
| Sign shows CLOSED after a restart | Expected: the status isn't stored. Tap OPEN again. |

---

## 5. How it works

### Overview

```
 iPads (.11/.12) ──┐                       ┌── app (Bun) ── status in memory
                   ├── nginx :80 ── IP rules┤                └── Postgres (tickets)
 display screen ───┘                       └── WebSocket /ws pushes status + "tickets changed"
```

- **Status sign:** the console sends `{"type":"set"}` over the WebSocket, and the server broadcasts `{"type":"status"}` to every page. The page only changes when the server echoes the status back, so every screen always matches the server.
- **Tickets:** the pages use the JSON API, and Postgres stores the tickets. After every change the server sends a data-free `tickets-changed` signal, and the other iPad refetches from the API.

### Stack

- [Bun](https://bun.com) 1.4.5: server, bundler and test runner (`Bun.serve`, `Bun.sql`, `bun test`). No Node, Express or Vite.
- React 19 pages, bundled by Bun's HTML imports. Zustand for client state. Plain CSS (`src/index.css`, colour variables at the top).
- PostgreSQL 17 via Bun's built-in SQL client. No ORM.
- nginx as reverse proxy and IP gatekeeper. Docker or Podman compose.

### Code map

```
index.ts                    entry: reads env, wires DB + routes, starts the server
src/server/app.ts           Bun.serve: pages, /ws protocol, in-memory status
src/server/ticketRoutes.ts  /api/tickets: content type, size limit, validation, status codes
src/server/validation.ts    pure input checks (ids, views, request bodies)
src/server/ticketRepo.ts    the fixed SQL queries
src/server/db.ts            lazy DB connection, connection-error detection, time zone
src/shared/tickets.ts       Ticket type + limits shared by server and browser
src/connection.ts           self-healing WebSocket used by every page
src/reconnectPolicy.ts      timing rules for reconnects and heartbeat
src/store.ts                client state (status, connected, ticket refresh signal)
src/ticketsApi.ts           browser calls to /api/tickets
src/ControlPanel.tsx        console page        src/DisplayPanel.tsx   visitor sign
src/TicketForm.tsx          new ticket page     src/RecordsView.tsx    records page + tabs
src/TicketCard.tsx          one ticket card     src/icons.tsx          inline SVG icons
db/init/01-schema.sql       tickets table       db/init/02-app-role.sh restricted DB login
nginx/default.conf          IP rules per path   nginx/snippets/        IP list + proxy settings
docker-compose.yml          the three containers
docker-compose.dev.yml      dev only: publishes Postgres on 127.0.0.1
tests/                      bun test suites
docs/superpowers/           design documents and implementation plans (history)
```

### Connection health (why iPads recover after sleep)

A sleeping iPad stops answering the server's keep-alive, the server drops its connection, and an ordinary page would silently ignore taps after wake-up. Every page therefore uses a self-healing connection (`src/connection.ts`):

- **Reconnects after any drop**, waiting 0.5 s, 1 s, 2 s and so on, up to 10 s between tries, forever.
- **Reconnects immediately on wake-up:** when the tab becomes visible, gets focus, or the network comes back. If the connection still looks open, it sends a ping to make sure.
- **Heartbeat:** while visible, a ping every 10 s. No answer within 5 s means the connection is dead, so it's replaced.
- **Connect timeout:** an attempt stuck "connecting" for 10 s is abandoned and retried.
- **No silent taps:** while disconnected, the console disables OPEN/CLOSED and shows "Reconnecting…". The display shows a small grey dot in the corner and keeps the last status.
- **Last resort:** after 2 minutes down, the page reloads once, but only if the server answers again. A blind reload could leave Safari stuck on an error page.

### Database

```
tickets(id bigint identity PK,
        name text (1–100), problem text (1–2000),
        created_at timestamptz, updated_at timestamptz,
        registered_at timestamptz NULL)      -- NULL = not registered yet
```

- Ticking sets `registered_at` (ticking twice keeps the first time). Unticking clears it. Ticking never deletes.
- The views are computed in SQL using calendar days in `APP_TIMEZONE`. The browser never sends dates.
- `db/init/` runs **once**, on an empty volume. Later schema changes would need a migration.

---

## 6. Security

**Access (nginx).** Staff IPs are listed in `nginx/snippets/control-ips.conf`.

| Path | Staff iPads | Everyone else |
|---|---|---|
| `/`, `/ticket`, `/records` | ✅ | ❌ 403 |
| `/api/` | ✅ | ❌ 403 |
| `/display` | ❌ 403 | ✅ |
| `/ws`, JS/CSS files | ✅ | ✅ (needed by all pages; no ticket data) |

**Query injection and input**
- Every database query uses Bun's SQL tagged template, so values are sent as bound parameters, never pasted into SQL. A name like `'); DROP TABLE tickets;--` is stored as plain text. (`sql.unsafe` is never used with request data.)
- Strict input checks:
  - only known fields, with the right types (`{"name": {"$gt": ""}}` is rejected)
  - ids must be plain positive numbers, and views come from a fixed list
  - JSON only, at most 16 KB
  - no control characters
  - lengths counted like the database counts them

**Database**
- The app logs in as `proxydisplay_app`, which may only read and write ticket rows. It **cannot** drop or alter tables or create anything. The `postgres` superuser is only used by the setup scripts and for admin work.
- Postgres has **no published port**; only the app container can reach it.
- Passwords live in `.env`, which is git-ignored and excluded from the image (`.dockerignore`).

**Errors and browsers**
- Error responses never contain database details; those go to the app log only.
- There are no CORS headers, so other websites can't use the API from a browser.
- Ticket text is shown as plain text (no HTML injection).

**Known limit.** Access is decided by IP address. Anyone **on the private network** who gives their device `192.168.4.11` or `.12` gets the staff pages. Keep unknown devices off that network: separate Wi-Fi password, MAC filtering, or locked switch ports.

---

## 7. Configuration reference

| Variable | Set in | Purpose |
|---|---|---|
| `POSTGRES_PASSWORD` | `.env` | Postgres superuser password (setup/admin only) |
| `APP_DB_PASSWORD` | `.env` | password of the app's restricted DB login |
| `DATABASE_URL` | `docker-compose.yml` (built from `APP_DB_PASSWORD`); `.env` for local dev | app's DB connection |
| `APP_TIMEZONE` | `docker-compose.yml` (`Europe/Zurich`) | time zone for Today/Yesterday/Week |
| `TEST_DATABASE_URL` | `.env` (dev only) | DB for integration tests; name must end in `_test` |
| `PORT` | env (default `3000`) | app port inside the container |
| `NODE_ENV` | `Dockerfile` (`production`) | turns off Bun's dev mode |

Generate passwords with `openssl rand -hex 32`. Hex keeps them safe inside `DATABASE_URL`.

---

## 8. Local development & tests

On a Mac with Podman (or Docker):

```bash
bun install
cp .env.example .env     # set both passwords, then uncomment DATABASE_URL / TEST_DATABASE_URL
                         # and paste the matching passwords into them

# Postgres only, published on 127.0.0.1:5432
podman compose -f docker-compose.yml -f docker-compose.dev.yml up -d db

bun run dev              # http://localhost:3000  (no nginx locally, so no IP rules)
```

Pages: `/`, `/display`, `/ticket` and `/records` on `http://localhost:3000`.

To test the **full stack with nginx** locally, run `podman compose up -d` and open `http://localhost/`. Your Mac isn't a staff IP, so staff pages give 403. To try them, add your Mac's address as seen by nginx (check the nginx log) to `control-ips.conf`. **Don't commit that line.**

### Tests

```bash
podman compose exec db createdb -U postgres proxydisplay_test   # once
bun test                    # 50 tests
bunx tsc --noEmit           # typecheck
```

- Database tests run only when `TEST_DATABASE_URL` is set. They refuse to run unless the database name ends in `_test`, because they drop and recreate the table.
- What's covered: input validation (including injection payloads), the API against real Postgres (views, midnight in Zurich, registered top-10, 404s), behaviour without a database, the WebSocket protocol, and reconnect/heartbeat logic against real servers.
- Not automated: the look of the pages and real iPad sleep behaviour. Check those by hand after UI changes.
