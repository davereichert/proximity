import { useState } from "react";
import { ApiError, deleteTicket, updateTicket } from "./ticketsApi";
import { formatDateTime } from "./formatDate";
import { CheckMarkIcon } from "./icons";
import { NAME_MAX, PROBLEM_MAX, type Ticket, type TicketPatch, type TicketView } from "./shared/tickets";

interface TicketCardProps {
  ticket: Ticket;
  view: TicketView;
  onRemoved(id: string): void;
  onUpdated(ticket: Ticket): void;
}

export function TicketCard({ ticket, view, onRemoved, onUpdated }: TicketCardProps) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(ticket.name);
  const [problem, setProblem] = useState(ticket.problem);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setMessage(null);
    try {
      await action();
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        setMessage("Already deleted on the other iPad");
        setTimeout(() => onRemoved(ticket.id), 1500);
        return;
      }
      setMessage("Action failed — please try again");
    } finally {
      setBusy(false);
    }
  }

  const save = (patch: TicketPatch, after: (t: Ticket) => void) =>
    run(async () => after(await updateTicket(ticket.id, patch)));

  function toggleRegistered(registered: boolean) {
    // In every tab, a toggled card leaves the current list.
    save({ registered }, () => onRemoved(ticket.id));
  }

  function saveEdit() {
    save({ name, problem }, (updated) => {
      setEditing(false);
      onUpdated(updated);
    });
  }

  // Load the current text each time: the other iPad may have edited the ticket
  // since this card was first shown, and stale text would overwrite that change.
  function startEdit() {
    setName(ticket.name);
    setProblem(ticket.problem);
    setMessage(null);
    setEditing(true);
  }

  function cancelEdit() {
    setName(ticket.name);
    setProblem(ticket.problem);
    setEditing(false);
  }

  function remove() {
    if (!window.confirm("Delete this ticket permanently?")) return;
    run(async () => {
      await deleteTicket(ticket.id);
      onRemoved(ticket.id);
    });
  }

  const canSave = name.trim().length > 0 && problem.trim().length > 0 && !busy;
  const registered = ticket.registeredAt !== null;

  return (
    <div className={`ticket-card ${registered ? "ticket-card--registered" : ""}`}>
      {!editing && (
        <button
          type="button"
          role="checkbox"
          aria-checked={registered}
          aria-label={registered ? "Registered — tap to undo" : "Mark as registered"}
          title={registered ? "Registered" : "Mark as registered"}
          className="ticket-card__check"
          disabled={busy}
          onClick={() => toggleRegistered(!registered)}
        >
          <span className="ticket-card__check-circle">
            <CheckMarkIcon className="ticket-card__check-icon" />
          </span>
        </button>
      )}

      {editing ? (
        <div className="ticket-card__edit">
          <input
            className="ticket-card__edit-input"
            aria-label="Name"
            value={name}
            maxLength={NAME_MAX}
            onChange={(e) => setName(e.target.value)}
          />
          <textarea
            className="ticket-card__edit-input ticket-card__edit-textarea"
            aria-label="Problem"
            value={problem}
            maxLength={PROBLEM_MAX}
            rows={4}
            onChange={(e) => setProblem(e.target.value)}
          />
        </div>
      ) : (
        <>
          <div className="ticket-card__header">
            <span className="ticket-card__name">{ticket.name}</span>
            <span className="ticket-card__date">{formatDateTime(ticket.createdAt)}</span>
          </div>
          <p className="ticket-card__problem">{ticket.problem}</p>
          {view === "registered" && ticket.registeredAt && (
            <p className="ticket-card__registered-at">Registered {formatDateTime(ticket.registeredAt)}</p>
          )}
        </>
      )}

      {message && (
        <p className="ticket-card__error" role="alert">
          {message}
        </p>
      )}

      <div className="ticket-card__footer">
        {editing ? (
          <>
            <button type="button" className="ticket-card__btn" onClick={cancelEdit} disabled={busy}>
              Cancel
            </button>
            <button
              type="button"
              className="ticket-card__btn ticket-card__btn--primary"
              onClick={saveEdit}
              disabled={!canSave}
            >
              Save
            </button>
          </>
        ) : (
          <>
            <button type="button" className="ticket-card__btn" onClick={startEdit} disabled={busy}>
              Edit
            </button>
            <button
              type="button"
              className="ticket-card__btn ticket-card__btn--danger"
              onClick={remove}
              disabled={busy}
            >
              Delete
            </button>
          </>
        )}
      </div>
    </div>
  );
}
