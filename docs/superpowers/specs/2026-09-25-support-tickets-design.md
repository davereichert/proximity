# Support ticket form + records view (UI-only round)

**Date:** 2026-09-25
**Status:** Approved for implementation

## Overview

Add two new staff-facing pages to the control console:

- A **ticket form** where a staff member logs a visitor's name and problem.
- A **records view** that lists past tickets as cards, with Today / Yesterday / Week filter buttons (Today selected by default).

This round builds the UI only. There is **no persistence** — form submissions are not stored anywhere (not even in-memory), and the records view shows hardcoded sample cards. Wiring up real storage (a database, per `CLAUDE.md`'s `bun:sqlite` guidance) and connecting the form to the records list is a separate, later round.

## Non-goals (explicitly out of scope for this round)

- No server-side storage of submitted tickets, in-memory or otherwise.
- No real filtering logic behind the Today/Yesterday/Week buttons — they only toggle visual active/inactive state.
- No link between a submitted ticket and the records list — submitting a ticket does not add a card to `/records`.
- No new API endpoints or WebSocket messages — the ticket form's "submit" is purely client-side (confirmation + redirect).
- No authentication or access control on the new pages (matches the app's current no-auth posture).

## Navigation & routing

- The control page (`src/ControlPanel.tsx`) gets two new buttons near the existing OPEN/CLOSED controls:
  - **"New Ticket"** → navigates to `/ticket`
  - **"Records"** → navigates to `/records`
- `index.ts` registers both new routes against a single shared HTML import, rather than one page per route:
  ```ts
  routes: {
    "/": control,
    "/display": display,
    "/ticket": workspace,
    "/records": workspace,
  }
  ```
- `workspace.html` → `src/workspace-entry.tsx` → `src/WorkspacePanel.tsx`. `WorkspacePanel` reads `window.location.pathname` once on mount and renders either `<TicketForm />` (for `/ticket`) or `<RecordsView />` (for `/records`). No client-side router library — a single pathname check is sufficient since there are only two routes sharing the bundle.
- Both new pages reuse the control page's dark theme (they're staff tools, not visitor-facing) — no new visual language, just new sections in `src/index.css`.

## Ticket form (`/ticket`)

Component: `src/TicketForm.tsx`

- Two fields:
  - **Name** — text input, required.
  - **Problem** — textarea, required.
- Validation: submit button is disabled until both fields are non-empty. No other validation.
- No visible date field. The date is captured automatically at submit time (`new Date()`) — not shown as an input, since nothing persists it yet anyway.
- Submit behavior (client-side only, nothing is sent to the server):
  1. Show a brief inline confirmation, e.g. `Ticket noted for {name}`.
  2. After ~1.5s, navigate back to `/` (the control page).
- Styling: reuse control-page dark theme conventions; button styling close to the existing `.switch-btn` family.

## Records view (`/records`)

Components: `src/RecordsView.tsx`, `src/TicketCard.tsx`

- Top bar: three buttons — **Today** (default active), **Yesterday**, **Week**.
  - Clicking a button only toggles which one is visually active (e.g. an `--active` class, same pattern as `.switch-btn--active` on the control page). No filtering of the displayed cards occurs.
- Below the filter bar: a list/grid of `TicketCard` components.
- `TicketCard` props: `{ name: string, date: string, problem: string }`. This is the exact shape a future real record will have, so the component doesn't need to change when persistence is added — only its data source does.
- Content for this round: 3 hardcoded sample cards, clearly marked in code (e.g. a comment and/or a `SAMPLE_TICKETS` constant) as placeholder data to be deleted once real records exist.
- Visual style: a white card on the page background, echoing the existing `.status-sign` card look on the display page, rather than inventing a new card style.

## File changes

- `index.ts` — add `/ticket` and `/records` routes, both pointing at the new `workspace.html` import.
- New files:
  - `workspace.html`
  - `src/workspace-entry.tsx`
  - `src/WorkspacePanel.tsx`
  - `src/TicketForm.tsx`
  - `src/RecordsView.tsx`
  - `src/TicketCard.tsx`
- `src/index.css` — new sections: ticket form styling, records/card styling, filter-button styling.
- `src/ControlPanel.tsx` — add "New Ticket" and "Records" nav buttons.

## Testing

Manual verification only (no backend logic to unit test in this round):

- `bun run dev`, confirm `/ticket` and `/records` both load via the shared `workspace.html` bundle.
- Fill and submit the ticket form: confirm both fields are required, confirmation message appears, and it redirects to `/` after the delay.
- Load `/records`: confirm Today is active by default, clicking Yesterday/Week toggles active state, and all 3 sample cards remain visible regardless of which filter is active.
- Confirm the new control-page buttons navigate to the correct routes.

## Future work (next round, not this one)

- Add `bun:sqlite`-backed storage for submitted tickets.
- Make the ticket form's submit actually persist a record.
- Make the records view fetch real records and make the Today/Yesterday/Week filters actually filter by date.
