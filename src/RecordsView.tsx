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
      <a className="back-link" href="/">← Console</a>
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
