import { useState, type FormEvent } from "react";
import { HeadsetIcon } from "./icons";
import { createTicket } from "./ticketsApi";
import { NAME_MAX, PROBLEM_MAX } from "./shared/tickets";

export function TicketForm() {
  const [name, setName] = useState("");
  const [problem, setProblem] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [failed, setFailed] = useState(false);
  const [confirmedName, setConfirmedName] = useState<string | null>(null);

  const canSubmit = name.trim().length > 0 && problem.trim().length > 0 && !submitting;

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!canSubmit) return;

    setSubmitting(true);
    setFailed(false);
    try {
      const ticket = await createTicket({ name, problem });
      setConfirmedName(ticket.name);
      setTimeout(() => {
        window.location.href = "/";
      }, 1500);
    } catch {
      // Keep what was typed so nothing is lost.
      setFailed(true);
      setSubmitting(false);
    }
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
      <a className="back-link" href="/">← Console</a>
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
          maxLength={NAME_MAX}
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
          maxLength={PROBLEM_MAX}
        />

        {failed && (
          <p className="ticket-form__error" role="alert">
            Could not save the ticket — please try again.
          </p>
        )}

        <button type="submit" className="ticket-form__submit" disabled={!canSubmit}>
          {submitting ? "Saving…" : "Submit"}
        </button>
      </form>
    </div>
  );
}
