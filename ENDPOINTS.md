# Endpoints & rules at a glance

Staff iPads: **192.168.4.11** and **192.168.4.12**. Everything goes through nginx on **port 80**.

## Pages

| URL | What | Who can open it |
|---|---|---|
| `/` | Control console: OPEN / CLOSED buttons | Staff iPads only |
| `/ticket` | New ticket form (name + problem) | Staff iPads only |
| `/records` | Ticket cards: Today · Yesterday · Week · Registered | Staff iPads only |
| `/display` | Visitor sign (English + German) | Everyone **except** staff iPads |

## Ticket API

Staff iPads only. JSON in, JSON out.

| Method | URL | Send | Get back |
|---|---|---|---|
| GET | `/api/tickets?view=today` | — | `200` list of tickets |
| GET | `/api/tickets?view=yesterday` | — | `200` list |
| GET | `/api/tickets?view=week` | — | `200` list (last 7 days) |
| GET | `/api/tickets?view=registered` | — | `200` last 10 registered |
| POST | `/api/tickets` | `{"name", "problem"}` | `201` new ticket |
| PATCH | `/api/tickets/:id` | any of `{"name", "problem", "registered": true/false}` | `200` updated ticket |
| DELETE | `/api/tickets/:id` | — | `204` |

A ticket looks like: `{"id": "7", "name": "...", "problem": "...", "createdAt": "...", "updatedAt": "...", "registeredAt": null}`

Errors are `{"error": "..."}` with one of these codes:

| Code | Meaning |
|---|---|
| `400` | bad input |
| `403` | not a staff iPad (nginx) |
| `404` | ticket doesn't exist |
| `413` | body over 16 KB |
| `415` | not JSON |
| `503` | database down |

## WebSocket `/ws`

Open to everyone. It carries **no ticket data**.

| Message | Direction | Meaning |
|---|---|---|
| `{"type":"set","status":"open"}` | page → server | change the sign (`open` / `closed`) |
| `{"type":"status","status":"open"}` | server → pages | current sign status |
| `{"type":"ping"}` / `{"type":"pong"}` | both | heartbeat every 10 s |
| `{"type":"subscribe","topic":"tickets"}` | staff page → server | get ticket-change signals |
| `{"type":"tickets-changed"}` | server → staff pages | "refetch the list" |

## Rules

**Tickets**
- Name: 1–100 characters. Problem: 1–2000 characters. Leading and trailing spaces are trimmed.
- Ticking **Registered** hides the ticket from Today/Yesterday/Week but **keeps it in the database**. The Registered tab shows the last 10, and you can untick there.
- **Delete** asks "are you sure?" and removes the ticket for good.
- Days are calendar days in **Europe/Zurich** time.
- A change on one iPad shows up on the other automatically.

**Security**
- Every database query uses bound parameters, so SQL injection payloads are stored as plain text.
- Unknown fields, wrong types and odd ids are rejected with `400`.
- The app's database login can only read and write ticket rows. It can't drop or alter tables.
- Postgres is not reachable from the network, only from the app container.
- Passwords live in `.env`, which is never committed and never copied into the image.

**Status sign**
- The status lives in memory, so it resets to **CLOSED** when the app restarts.
- Pages reconnect by themselves after sleep, Wi-Fi drops or a server restart. While disconnected, the control page shows "Reconnecting…" and disables its buttons.

## Containers

| Container | Image | Port |
|---|---|---|
| `nginx` | nginx 1.27 | **80** (the only published port) |
| `app` | Bun 1.4.5 | 3000 (internal) |
| `db` | Postgres 17 | 5432 (internal) |

Setup and offline notes: [README.md](README.md) · Full details: [ARCHITECTURE.md](ARCHITECTURE.md)
