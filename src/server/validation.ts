// Pure input validation for the ticket API. Everything coming from a request
// passes through here before it gets near SQL.

import {
  NAME_MAX,
  PROBLEM_MAX,
  TICKET_VIEWS,
  codePointLength,
  type TicketInput,
  type TicketPatch,
  type TicketView,
} from "../shared/tickets";

export type Result<T> =
  | { ok: true; value: T }
  | { ok: false; status: 400 | 413 | 415; error: string };

const ok = <T>(value: T): Result<T> => ({ ok: true, value });
const fail = (error: string): Result<never> => ({ ok: false, status: 400, error });

const ID_PATTERN = /^[1-9][0-9]{0,18}$/;
const BIGINT_MAX = 9223372036854775807n;
// After CR normalisation: everything below 0x20 except \t (0x09) and \n (0x0A), plus DEL.
const FORBIDDEN_CONTROL = /[\u0000-\u0008\u000B-\u001F\u007F]/;

type PlainObject = Record<string, unknown>;

function isPlainObject(value: unknown): value is PlainObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasOnlyKeys(obj: PlainObject, allowed: readonly string[]): boolean {
  return Object.keys(obj).every((key) => allowed.includes(key));
}

function cleanText(value: unknown, max: number, field: string): Result<string> {
  if (typeof value !== "string") return fail(`Invalid ${field}`);
  const text = value.replace(/\r\n?/g, "\n").trim();
  if (text.length === 0) return fail(`Invalid ${field}`);
  if (codePointLength(text) > max) return fail(`Invalid ${field}`);
  if (FORBIDDEN_CONTROL.test(text)) return fail(`Invalid ${field}`);
  return ok(text);
}

export function parseTicketId(raw: string): Result<string> {
  if (!ID_PATTERN.test(raw) || BigInt(raw) > BIGINT_MAX) return fail("Invalid ticket id");
  return ok(raw);
}

export function parseView(raw: string | null): Result<TicketView> {
  const view = TICKET_VIEWS.find((v) => v === raw);
  return view ? ok(view) : fail("Invalid view");
}

export function validateCreate(body: unknown): Result<TicketInput> {
  if (!isPlainObject(body) || !hasOnlyKeys(body, ["name", "problem"])) return fail("Invalid ticket");
  const name = cleanText(body.name, NAME_MAX, "name");
  if (!name.ok) return name;
  const problem = cleanText(body.problem, PROBLEM_MAX, "problem");
  if (!problem.ok) return problem;
  return ok({ name: name.value, problem: problem.value });
}

export function validatePatch(body: unknown): Result<TicketPatch> {
  if (!isPlainObject(body) || !hasOnlyKeys(body, ["name", "problem", "registered"])) {
    return fail("Invalid update");
  }
  if (Object.keys(body).length === 0) return fail("Nothing to update");

  const patch: TicketPatch = {};
  if ("name" in body) {
    const name = cleanText(body.name, NAME_MAX, "name");
    if (!name.ok) return name;
    patch.name = name.value;
  }
  if ("problem" in body) {
    const problem = cleanText(body.problem, PROBLEM_MAX, "problem");
    if (!problem.ok) return problem;
    patch.problem = problem.value;
  }
  if ("registered" in body) {
    if (typeof body.registered !== "boolean") return fail("Invalid registered flag");
    patch.registered = body.registered;
  }
  return ok(patch);
}
