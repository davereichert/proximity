import { TicketForm } from "./TicketForm";
import { RecordsView } from "./RecordsView";

export function WorkspacePanel() {
  const pathname = window.location.pathname;

  if (pathname === "/records") {
    return <RecordsView />;
  }

  return <TicketForm />;
}
