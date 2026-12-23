import { create } from "zustand";
import { createConnection } from "./connection";

export type SupportStatus = "open" | "closed";

interface SupportStore {
  status: SupportStatus;
  connected: boolean;
  /** Bumped whenever ticket data may have changed (other iPad edited, or we reconnected). */
  ticketsVersion: number;
  setStatus: (status: SupportStatus) => void;
}

const wsProtocol = location.protocol === "https:" ? "wss" : "ws";
let ticketSync = false;

export const useSupportStore = create<SupportStore>(() => ({
  status: "closed",
  connected: false,
  ticketsVersion: 0,
  // Never set status locally: the UI updates when the server echoes it back,
  // which keeps every page in sync with the server.
  setStatus: (status) => {
    connection.send({ type: "set", status });
  },
}));

const bumpTickets = () => useSupportStore.setState((s) => ({ ticketsVersion: s.ticketsVersion + 1 }));

const connection = createConnection({
  url: `${wsProtocol}://${location.host}/ws`,
  onOpen: () => {
    useSupportStore.setState({ connected: true });
    if (ticketSync) {
      connection.send({ type: "subscribe", topic: "tickets" });
      bumpTickets(); // catch up on anything missed while disconnected
    }
  },
  onClose: () => useSupportStore.setState({ connected: false }),
  onMessage: (data) => {
    const msg = data as { type?: unknown; status?: unknown };
    if (msg?.type === "status" && (msg.status === "open" || msg.status === "closed")) {
      useSupportStore.setState({ status: msg.status });
    } else if (msg?.type === "tickets-changed") {
      bumpTickets();
    }
  },
});

/** Staff pages call this to get `ticketsVersion` bumps when tickets change. Idempotent. */
export function enableTicketSync(): void {
  if (ticketSync) return;
  ticketSync = true;
  connection.send({ type: "subscribe", topic: "tickets" });
}
