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
