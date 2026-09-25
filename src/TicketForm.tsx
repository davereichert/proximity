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

    setConfirmedName(name.trim());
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
