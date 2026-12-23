// Ticket types and limits shared by the server and the browser pages.

export const NAME_MAX = 100;
export const PROBLEM_MAX = 2000;
export const MAX_BODY_BYTES = 16384;

export const TICKET_VIEWS = ["today", "yesterday", "week", "registered"] as const;
export type TicketView = (typeof TICKET_VIEWS)[number];

export interface Ticket {
  id: string;
  name: string;
  problem: string;
  createdAt: string;
  updatedAt: string;
  registeredAt: string | null;
}

export interface TicketInput {
  name: string;
  problem: string;
}

export interface TicketPatch {
  name?: string;
  problem?: string;
  registered?: boolean;
}

/** Length in Unicode code points — matches Postgres char_length(). */
export function codePointLength(s: string): number {
  return [...s].length;
}
