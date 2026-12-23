import { useCallback, useEffect, useRef, useState } from "react";
import { TicketCard } from "./TicketCard";
import { listTickets } from "./ticketsApi";
import { useSupportStore } from "./store";
import type { Ticket, TicketView } from "./shared/tickets";

const FILTERS: { key: TicketView; label: string }[] = [
  { key: "today", label: "Today" },
  { key: "yesterday", label: "Yesterday" },
  { key: "week", label: "Week" },
  { key: "registered", label: "Registered" },
];

type LoadState = "loading" | "ready" | "error";

export function RecordsView() {
  const [activeFilter, setActiveFilter] = useState<TicketView>("today");
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [state, setState] = useState<LoadState>("loading");
  const ticketsVersion = useSupportStore((s) => s.ticketsVersion);
  const requestId = useRef(0);

  const load = useCallback(
    async (showSpinner: boolean) => {
      const id = ++requestId.current;
      if (showSpinner) setState("loading");
      try {
        const result = await listTickets(activeFilter);
        if (id !== requestId.current) return; // a newer request superseded this one
        setTickets(result);
        setState("ready");
      } catch {
        if (id === requestId.current) setState("error");
      }
    },
    [activeFilter],
  );

  // Switching tabs shows the spinner; background refreshes don't.
  useEffect(() => {
    load(true);
  }, [load]);

  useEffect(() => {
    if (ticketsVersion > 0) load(false);
  }, [ticketsVersion]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible") load(false);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [load]);

  const removeTicket = (id: string) => setTickets((list) => list.filter((t) => t.id !== id));
  const replaceTicket = (ticket: Ticket) => setTickets((list) => list.map((t) => (t.id === ticket.id ? ticket : t)));

  return (
    <div className="control-page records-page">
      <a className="back-link" href="/">← Console</a>
      <header className="control-header">
        <div>
          <div className="control-header__title">Records</div>
          <div className="control-header__subtitle">Logged tickets</div>
        </div>
      </header>

      <div className="records-filter-bar">
        {FILTERS.map((filter) => (
          <button
            key={filter.key}
            type="button"
            className={`records-filter-btn ${activeFilter === filter.key ? "records-filter-btn--active" : ""}`}
            onClick={() => setActiveFilter(filter.key)}
            aria-pressed={activeFilter === filter.key}
          >
            {filter.label}
          </button>
        ))}
      </div>

      {state === "loading" && <p className="records-state">Loading…</p>}
      {state === "error" && (
        <div className="records-state">
          <p>Could not load tickets</p>
          <button type="button" className="ticket-card__btn" onClick={() => load(true)}>
            Retry
          </button>
        </div>
      )}
      {state === "ready" && tickets.length === 0 && <p className="records-state">No tickets</p>}
      {state === "ready" && tickets.length > 0 && (
        <div className="records-grid">
          {tickets.map((ticket) => (
            <TicketCard
              key={ticket.id}
              ticket={ticket}
              view={activeFilter}
              onRemoved={removeTicket}
              onUpdated={replaceTicket}
            />
          ))}
        </div>
      )}
    </div>
  );
}
