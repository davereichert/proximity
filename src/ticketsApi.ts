// Browser-side calls to the ticket API. Throws ApiError on any failure;
// status 0 means the request never reached the server.

import type { Ticket, TicketInput, TicketPatch, TicketView } from "./shared/tickets";

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, { ...init, cache: "no-store" });
  } catch {
    throw new ApiError(0, "Network error");
  }
  if (!res.ok) {
    let message = `Request failed (${res.status})`;
    try {
      const body = await res.json();
      if (typeof body?.error === "string") message = body.error;
    } catch {
      // non-JSON error body (e.g. nginx 403 page)
    }
    throw new ApiError(res.status, message);
  }
  return (res.status === 204 ? undefined : await res.json()) as T;
}

const jsonInit = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

export async function listTickets(view: TicketView): Promise<Ticket[]> {
  return (await request<{ tickets: Ticket[] }>(`/api/tickets?view=${encodeURIComponent(view)}`)).tickets;
}

export async function createTicket(input: TicketInput): Promise<Ticket> {
  return (await request<{ ticket: Ticket }>("/api/tickets", jsonInit("POST", input))).ticket;
}

export async function updateTicket(id: string, patch: TicketPatch): Promise<Ticket> {
  return (await request<{ ticket: Ticket }>(`/api/tickets/${encodeURIComponent(id)}`, jsonInit("PATCH", patch))).ticket;
}

export async function deleteTicket(id: string): Promise<void> {
  await request<void>(`/api/tickets/${encodeURIComponent(id)}`, { method: "DELETE" });
}
