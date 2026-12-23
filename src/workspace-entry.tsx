import React from "react";
import { createRoot } from "react-dom/client";
import { WorkspacePanel } from "./WorkspacePanel";
import { enableTicketSync } from "./store";
import "./index.css";

// Refresh the records list when the other iPad changes a ticket.
enableTicketSync();

const container = document.getElementById("root")!;
createRoot(container).render(
  <React.StrictMode>
    <WorkspacePanel />
  </React.StrictMode>
);
