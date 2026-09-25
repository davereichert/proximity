# Support Ticket Form + Records View Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a staff-facing "New Ticket" form (name + problem) and a "Records" view (card list + Today/Yesterday/Week filter buttons) to the support-status control console, as a UI-only round with no backend persistence.

**Architecture:** Two new routes, `/ticket` and `/records`, both served by a single shared HTML bundle (`workspace.html` → `src/WorkspacePanel.tsx`), which switches between `<TicketForm />` and `<RecordsView />` based on `window.location.pathname`. This mirrors the existing `index.html`/`display.html` per-page pattern already used by `index.ts`, just with one bundle covering two routes instead of two bundles. No client-side router library, no new server endpoints, no database.

**Tech Stack:** Bun.serve() HTML-import routing, React 19 function components, plain CSS in `src/index.css` (existing conventions), no new dependencies.

## Global Constraints

- Runtime is Bun — use `bun run dev` to run the server; no Node/Vite/Express (per `CLAUDE.md`).
- No new npm dependencies — build with the existing React 19 + Zustand + plain-CSS stack.
- No persistence in this round — ticket submissions and the records list are not saved anywhere (in-memory or otherwise). See `docs/superpowers/specs/2026-09-25-support-tickets-design.md` Non-goals.
- No real filtering logic behind the Today/Yesterday/Week buttons — visual active/inactive toggle only.
- No new server routes/endpoints beyond the two new static page routes (`/ticket`, `/records`); no WebSocket message changes.
- No authentication/access control added to the new pages.
- Reuse the control page's dark theme for both new pages (`--navy-*`, `--slate-*`, `--accent-blue` CSS variables already defined in `src/index.css`); cards echo the existing `.status-sign` white-card look from the display page.
- This app has no automated test runner configured (`package.json` has no `test` script, no test files exist). Per the approved spec, verification for this round is manual (dev server + browser/curl checks) — each task's testing steps reflect that instead of `bun test`.

---

### Task 1: Workspace routing scaffold

**Files:**
- Create: `workspace.html`
- Create: `src/workspace-entry.tsx`
- Create: `src/WorkspacePanel.tsx`
- Modify: `index.ts:1-3` (imports), `index.ts:19-22` (routes)

**Interfaces:**
- Consumes: nothing new (uses existing `src/index.css`, already-imported by the entry file).
- Produces: `WorkspacePanel` — a zero-prop React function component, default export style matches existing components (named export `WorkspacePanel`). Later tasks (2 and 3) will modify this file to swap its two placeholder branches for real components. Routes `/ticket` and `/records` both resolve to `workspace.html`.

- [ ] **Step 1: Create `workspace.html`**

```html
<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Support Console &middot; Workspace</title>
    <link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E%3Ccircle cx='12' cy='12' r='11' fill='%232563eb'/%3E%3Cpath d='M4 13v-1a8 8 0 0 1 16 0v1' stroke='white' stroke-width='1.8' fill='none' stroke-linecap='round'/%3E%3Crect x='3' y='13' width='4' height='6' rx='1.5' fill='white'/%3E%3Crect x='17' y='13' width='4' height='6' rx='1.5' fill='white'/%3E%3C/svg%3E" />
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="./src/workspace-entry.tsx"></script>
  </body>
</html>
```

- [ ] **Step 2: Create `src/workspace-entry.tsx`**

```tsx
import React from "react";
import { createRoot } from "react-dom/client";
import { WorkspacePanel } from "./WorkspacePanel";
import "./index.css";

const container = document.getElementById("root")!;
createRoot(container).render(
  <React.StrictMode>
    <WorkspacePanel />
  </React.StrictMode>
);
```

- [ ] **Step 3: Create `src/WorkspacePanel.tsx` with placeholder branches**

```tsx
export function WorkspacePanel() {
  const pathname = window.location.pathname;
  const label = pathname === "/records" ? "Records placeholder" : "Ticket placeholder";

  return (
    <div className="control-page">
      <p>{label}</p>
    </div>
  );
}
```

- [ ] **Step 4: Register the new routes in `index.ts`**

Modify the import block at the top of `index.ts` (currently):

```ts
import control from "./index.html";
import display from "./display.html";
import type { ServerWebSocket } from "bun";
```

to:

```ts
import control from "./index.html";
import display from "./display.html";
import workspace from "./workspace.html";
import type { ServerWebSocket } from "bun";
```

Modify the `routes` object (currently):

```ts
  routes: {
    "/": control,
    "/display": display,
  },
```

to:

```ts
  routes: {
    "/": control,
    "/display": display,
    "/ticket": workspace,
    "/records": workspace,
  },
```

- [ ] **Step 5: Verify routing manually**

Run: `bun run dev`

Then in a separate terminal:

```bash
curl -s -o /dev/null -w "%{http_code}\n" http://localhost:3000/ticket
curl -s -o /dev/null -w "%{http_code}\n" http://localhost:3000/records
```

Expected: both print `200`.

Then open `http://localhost:3000/ticket` in a browser — expect a dark page showing the text "Ticket placeholder". Open `http://localhost:3000/records` — expect the same dark page showing "Records placeholder".

- [ ] **Step 6: Commit**

```bash
git add workspace.html src/workspace-entry.tsx src/WorkspacePanel.tsx index.ts
git commit -m "feat: scaffold /ticket and /records routes on a shared workspace page"
```

---

### Task 2: Ticket form

**Files:**
- Create: `src/TicketForm.tsx`
- Modify: `src/WorkspacePanel.tsx` (replace the ticket placeholder branch)
- Modify: `src/index.css` (append new section)

**Interfaces:**
- Consumes: `HeadsetIcon` from `src/icons.tsx` (existing, used elsewhere by `src/ControlPanel.tsx`).
- Produces: `TicketForm` — zero-prop React function component, named export. `WorkspacePanel` renders it for any pathname other than `/records`.

- [ ] **Step 1: Create `src/TicketForm.tsx`**

```tsx
import { useState, type FormEvent } from "react";
import { HeadsetIcon } from "./icons";

export function TicketForm() {
  const [name, setName] = useState("");
  const [problem, setProblem] = useState("");
  const [confirmedName, setConfirmedName] = useState<string | null>(null);

  const canSubmit = name.trim().length > 0 && problem.trim().length > 0;

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!canSubmit) return;

    setConfirmedName(name);
    setTimeout(() => {
      window.location.href = "/";
    }, 1500);
  }

  if (confirmedName) {
    return (
      <div className="control-page ticket-page">
        <div className="ticket-confirmation">Ticket noted for {confirmedName}</div>
      </div>
    );
  }

  return (
    <div className="control-page ticket-page">
      <header className="control-header">
        <div className="control-header__logo">
          <HeadsetIcon className="control-header__logo-icon" />
        </div>
        <div>
          <div className="control-header__title">New Ticket</div>
          <div className="control-header__subtitle">Log a visitor's name and problem</div>
        </div>
      </header>

      <form className="ticket-form" onSubmit={handleSubmit}>
        <label className="ticket-form__label" htmlFor="ticket-name">
          Name
        </label>
        <input
          id="ticket-name"
          className="ticket-form__input"
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Visitor's name"
        />

        <label className="ticket-form__label" htmlFor="ticket-problem">
          Problem
        </label>
        <textarea
          id="ticket-problem"
          className="ticket-form__textarea"
          value={problem}
          onChange={(e) => setProblem(e.target.value)}
          placeholder="Describe the problem"
          rows={6}
        />

        <button type="submit" className="ticket-form__submit" disabled={!canSubmit}>
          Submit
        </button>
      </form>
    </div>
  );
}
```

- [ ] **Step 2: Wire `TicketForm` into `WorkspacePanel`**

Replace the full contents of `src/WorkspacePanel.tsx` with:

```tsx
import { TicketForm } from "./TicketForm";

export function WorkspacePanel() {
  const pathname = window.location.pathname;

  if (pathname === "/records") {
    return (
      <div className="control-page">
        <p>Records placeholder</p>
      </div>
    );
  }

  return <TicketForm />;
}
```

- [ ] **Step 3: Append ticket form styling to `src/index.css`**

Add this new section at the end of `src/index.css`:

```css

/* Ticket Form Page */

.ticket-page {
  justify-content: flex-start;
}

.ticket-form {
  width: 100%;
  max-width: 640px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.ticket-form__label {
  font-size: 15px;
  font-weight: 600;
  color: var(--slate-300);
}

.ticket-form__input,
.ticket-form__textarea {
  width: 100%;
  border-radius: 12px;
  border: 2px solid var(--navy-700);
  background: var(--navy-800);
  color: var(--slate-100);
  padding: 14px 16px;
  font-size: 16px;
  font-family: inherit;
  resize: vertical;
}

.ticket-form__input:focus,
.ticket-form__textarea:focus {
  outline: none;
  border-color: var(--accent-blue);
}

.ticket-form__submit {
  margin-top: 8px;
  padding: 16px;
  border-radius: 12px;
  border: none;
  background: var(--accent-blue);
  color: white;
  font-size: 18px;
  font-weight: 700;
  cursor: pointer;
}

.ticket-form__submit:disabled {
  background: var(--navy-700);
  color: var(--slate-400);
  cursor: not-allowed;
}

.ticket-confirmation {
  font-size: clamp(20px, 3vw, 28px);
  font-weight: 700;
  color: #4ade80;
}
```

- [ ] **Step 4: Verify manually**

Run: `bun run dev`, open `http://localhost:3000/ticket`.

Expected:
- The Submit button is disabled while either Name or Problem is empty.
- Typing a name and a problem enables Submit.
- Clicking Submit shows "Ticket noted for {name}" in place of the form.
- After ~1.5 seconds, the browser navigates to `http://localhost:3000/`.

- [ ] **Step 5: Commit**

```bash
git add src/TicketForm.tsx src/WorkspacePanel.tsx src/index.css
git commit -m "feat: add ticket form with confirm-then-redirect submit"
```

---

### Task 3: Records view and ticket card

**Files:**
- Create: `src/TicketCard.tsx`
- Create: `src/RecordsView.tsx`
- Modify: `src/WorkspacePanel.tsx` (replace the records placeholder branch)
- Modify: `src/index.css` (append new section)

**Interfaces:**
- Consumes: nothing new.
- Produces:
  - `TicketCard` — React function component, named export, props `{ name: string; date: string; problem: string }`. This is the shape a future real record will have.
  - `RecordsView` — zero-prop React function component, named export. `WorkspacePanel` renders it when `pathname === "/records"`.

- [ ] **Step 1: Create `src/TicketCard.tsx`**

```tsx
interface TicketCardProps {
  name: string;
  date: string;
  problem: string;
}

export function TicketCard({ name, date, problem }: TicketCardProps) {
  return (
    <div className="ticket-card">
      <div className="ticket-card__header">
        <span className="ticket-card__name">{name}</span>
        <span className="ticket-card__date">{date}</span>
      </div>
      <p className="ticket-card__problem">{problem}</p>
    </div>
  );
}
```

- [ ] **Step 2: Create `src/RecordsView.tsx`**

```tsx
import { useState } from "react";
import { TicketCard } from "./TicketCard";

type RecordsFilter = "today" | "yesterday" | "week";

// Placeholder data until real ticket storage exists.
// See docs/superpowers/specs/2026-09-25-support-tickets-design.md — delete
// this once /ticket submissions are persisted and this view reads real records.
const SAMPLE_TICKETS = [
  { name: "Jane Doe", date: "2026-09-25", problem: "Printer won't connect to WiFi." },
  { name: "Tom Fischer", date: "2026-09-24", problem: "Laptop won't boot past login screen." },
  { name: "Maria Keller", date: "2026-09-20", problem: "Can't access shared drive." },
];

const FILTERS: { key: RecordsFilter; label: string }[] = [
  { key: "today", label: "Today" },
  { key: "yesterday", label: "Yesterday" },
  { key: "week", label: "Week" },
];

export function RecordsView() {
  const [activeFilter, setActiveFilter] = useState<RecordsFilter>("today");

  return (
    <div className="control-page records-page">
      <header className="control-header">
        <div>
          <div className="control-header__title">Records</div>
          <div className="control-header__subtitle">Recently logged tickets</div>
        </div>
      </header>

      <div className="records-filter-bar">
        {FILTERS.map((filter) => (
          <button
            key={filter.key}
            type="button"
            className={`records-filter-btn ${
              activeFilter === filter.key ? "records-filter-btn--active" : ""
            }`}
            onClick={() => setActiveFilter(filter.key)}
          >
            {filter.label}
          </button>
        ))}
      </div>

      <div className="records-grid">
        {SAMPLE_TICKETS.map((ticket, index) => (
          <TicketCard key={index} {...ticket} />
        ))}
      </div>
    </div>
  );
}
```

- [ ] **Step 3: Wire `RecordsView` into `WorkspacePanel`**

Replace the full contents of `src/WorkspacePanel.tsx` with:

```tsx
import { TicketForm } from "./TicketForm";
import { RecordsView } from "./RecordsView";

export function WorkspacePanel() {
  const pathname = window.location.pathname;

  if (pathname === "/records") {
    return <RecordsView />;
  }

  return <TicketForm />;
}
```

- [ ] **Step 4: Append records/card styling to `src/index.css`**

Add this new section at the end of `src/index.css`:

```css

/* Records Page */

.records-page {
  align-items: stretch;
}

.records-filter-bar {
  width: 100%;
  max-width: 1000px;
  align-self: center;
  display: flex;
  gap: 12px;
}

.records-filter-btn {
  flex: 1;
  padding: 14px;
  border-radius: 12px;
  border: 2px solid var(--navy-700);
  background: var(--navy-800);
  color: var(--slate-300);
  font-size: 16px;
  font-weight: 700;
  cursor: pointer;
  opacity: 0.7;
}

.records-filter-btn--active {
  opacity: 1;
  border-color: var(--accent-blue);
  background: rgba(37, 99, 235, 0.25);
  color: var(--slate-100);
}

.records-grid {
  width: 100%;
  max-width: 1000px;
  align-self: center;
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(280px, 1fr));
  gap: 16px;
}

.ticket-card {
  background: #ffffff;
  border-radius: 12px;
  padding: 18px 20px;
  box-shadow: 0 12px 30px rgba(15, 23, 42, 0.15);
}

.ticket-card__header {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  gap: 12px;
  margin-bottom: 8px;
}

.ticket-card__name {
  font-weight: 700;
  color: #111827;
  font-size: 17px;
}

.ticket-card__date {
  color: #6b7280;
  font-size: 13px;
}

.ticket-card__problem {
  margin: 0;
  color: #374151;
  font-size: 15px;
  line-height: 1.4;
}
```

- [ ] **Step 5: Verify manually**

Run: `bun run dev`, open `http://localhost:3000/records`.

Expected:
- "Today" is active (highlighted) by default.
- All 3 sample cards (Jane Doe, Tom Fischer, Maria Keller) are visible, each showing name, date, and problem text.
- Clicking "Yesterday" or "Week" changes which button is highlighted, but all 3 cards remain visible (no filtering).

- [ ] **Step 6: Commit**

```bash
git add src/TicketCard.tsx src/RecordsView.tsx src/WorkspacePanel.tsx src/index.css
git commit -m "feat: add records view with sample ticket cards and filter buttons"
```

---

### Task 4: Control page navigation

**Files:**
- Modify: `src/ControlPanel.tsx:31-55` (insert nav links after `.switch-grid`)
- Modify: `src/index.css` (append new section)

**Interfaces:**
- Consumes: routes `/ticket` and `/records` (produced by Task 1).
- Produces: nothing consumed by later tasks — this is the last task.

- [ ] **Step 1: Add nav links to `src/ControlPanel.tsx`**

The current end of the component (lines 31-58) is:

```tsx
      <div className="switch-grid">
        <button
          type="button"
          className={`switch-btn switch-btn--open ${
            status === "open" ? "switch-btn--active" : ""
          }`}
          onClick={() => setStatus("open")}
          aria-pressed={status === "open"}
        >
          <CheckCircleIcon className="switch-btn__icon" />
          <span className="switch-btn__label">OPEN</span>
        </button>

        <button
          type="button"
          className={`switch-btn switch-btn--closed ${
            status === "closed" ? "switch-btn--active" : ""
          }`}
          onClick={() => setStatus("closed")}
          aria-pressed={status === "closed"}
        >
          <CloseCircleIcon className="switch-btn__icon" />
          <span className="switch-btn__label">CLOSED</span>
        </button>
      </div>
    </div>
  );
}
```

Replace it with (adds a `control-nav` block right after `.switch-grid`, before the closing `.control-page` div):

```tsx
      <div className="switch-grid">
        <button
          type="button"
          className={`switch-btn switch-btn--open ${
            status === "open" ? "switch-btn--active" : ""
          }`}
          onClick={() => setStatus("open")}
          aria-pressed={status === "open"}
        >
          <CheckCircleIcon className="switch-btn__icon" />
          <span className="switch-btn__label">OPEN</span>
        </button>

        <button
          type="button"
          className={`switch-btn switch-btn--closed ${
            status === "closed" ? "switch-btn--active" : ""
          }`}
          onClick={() => setStatus("closed")}
          aria-pressed={status === "closed"}
        >
          <CloseCircleIcon className="switch-btn__icon" />
          <span className="switch-btn__label">CLOSED</span>
        </button>
      </div>

      <div className="control-nav">
        <a className="control-nav__link" href="/ticket">
          New Ticket
        </a>
        <a className="control-nav__link" href="/records">
          Records
        </a>
      </div>
    </div>
  );
}
```

- [ ] **Step 2: Append nav styling to `src/index.css`**

Add this new section at the end of `src/index.css`:

```css

/* Control Page Navigation */

.control-nav {
  width: 100%;
  max-width: 1000px;
  display: flex;
  gap: 16px;
}

.control-nav__link {
  flex: 1;
  text-align: center;
  padding: 16px;
  border-radius: 14px;
  background: var(--navy-800);
  border: 2px solid var(--navy-700);
  color: var(--slate-100);
  font-weight: 700;
  font-size: 16px;
  text-decoration: none;
}

.control-nav__link:active {
  transform: scale(0.98);
}
```

- [ ] **Step 3: Verify the full flow manually**

Run: `bun run dev`, open `http://localhost:3000/`.

Expected:
- Two new buttons, "New Ticket" and "Records", appear below the OPEN/CLOSED switches.
- Clicking "New Ticket" navigates to `/ticket`; filling and submitting the form redirects back to `/` after the confirmation.
- Clicking "Records" navigates to `/records` and shows the 3 sample cards with "Today" active by default.
- Browser back button from either page returns to `/`.

- [ ] **Step 4: Commit**

```bash
git add src/ControlPanel.tsx src/index.css
git commit -m "feat: add New Ticket and Records navigation to control page"
```
