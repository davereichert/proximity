import { test, expect, describe } from "bun:test";
import { parseTicketId, parseView, validateCreate, validatePatch } from "../src/server/validation";

const bad = (r: { ok: boolean }) => expect(r.ok).toBe(false);

describe("validateCreate", () => {
  test("accepts and trims", () => {
    expect(validateCreate({ name: "  Jane  ", problem: " Printer \n broken " })).toEqual({
      ok: true,
      value: { name: "Jane", problem: "Printer \n broken" },
    });
  });

  test("normalises CRLF and CR to LF", () => {
    expect(validateCreate({ name: "a", problem: "x\r\ny\rz" })).toEqual({
      ok: true,
      value: { name: "a", problem: "x\ny\nz" },
    });
  });

  test("100 emoji name is allowed, 101 is not", () => {
    expect(validateCreate({ name: "😀".repeat(100), problem: "p" }).ok).toBe(true);
    bad(validateCreate({ name: "😀".repeat(101), problem: "p" }));
  });

  test("problem limit 2000", () => {
    expect(validateCreate({ name: "a", problem: "x".repeat(2000) }).ok).toBe(true);
    bad(validateCreate({ name: "a", problem: "x".repeat(2001) }));
  });

  test("rejects empty / whitespace-only", () => {
    bad(validateCreate({ name: "   ", problem: "p" }));
    bad(validateCreate({ name: "a", problem: "\n\t " }));
  });

  test("rejects wrong types incl. operator objects", () => {
    bad(validateCreate({ name: { $gt: "" }, problem: "p" }));
    bad(validateCreate({ name: 1, problem: "p" }));
    bad(validateCreate({ name: ["a"], problem: "p" }));
    bad(validateCreate({ name: null, problem: "p" }));
  });

  test("rejects missing and unknown keys", () => {
    bad(validateCreate({ name: "a" }));
    bad(validateCreate({ name: "a", problem: "p", id: "5" }));
    bad(validateCreate({ name: "a", problem: "p", registered: true }));
  });

  test("rejects non-object bodies", () => {
    for (const b of [null, [], "x", 5, true]) bad(validateCreate(b));
  });

  test("rejects control characters except \\n and \\t", () => {
    bad(validateCreate({ name: "a\u0000b", problem: "p" }));
    bad(validateCreate({ name: "a", problem: "p\u001bq" }));
    expect(validateCreate({ name: "a", problem: "p\tq" }).ok).toBe(true);
  });

  test("SQL payloads are just text", () => {
    const name = "'); DROP TABLE tickets;--";
    expect(validateCreate({ name, problem: "p" })).toEqual({ ok: true, value: { name, problem: "p" } });
  });

  test("errors are status 400", () => {
    expect(validateCreate({})).toMatchObject({ ok: false, status: 400 });
  });
});

describe("validatePatch", () => {
  test("accepts any non-empty subset", () => {
    expect(validatePatch({ registered: true })).toEqual({ ok: true, value: { registered: true } });
    expect(validatePatch({ name: " B " })).toEqual({ ok: true, value: { name: "B" } });
  });

  test("rejects empty patch, unknown keys, wrong types", () => {
    bad(validatePatch({}));
    bad(validatePatch({ registered_at: null }));
    bad(validatePatch({ registered: "true" }));
    bad(validatePatch({ registered: 1 }));
    bad(validatePatch({ name: "" }));
  });
});

describe("parseTicketId", () => {
  test("accepts positive integers", () => {
    expect(parseTicketId("1")).toEqual({ ok: true, value: "1" });
    expect(parseTicketId("9223372036854775807").ok).toBe(true);
  });

  test("rejects everything else", () => {
    for (const s of [
      "0",
      "-1",
      "01",
      "1e3",
      "1.0",
      " 1",
      "1; DROP TABLE tickets",
      "",
      "12345678901234567890",
      "9223372036854775808",
    ]) {
      bad(parseTicketId(s));
    }
  });
});

describe("parseView", () => {
  test("allowlist only", () => {
    expect(parseView("registered")).toEqual({ ok: true, value: "registered" });
    for (const v of [null, "", "all", "Today", "today;--"]) bad(parseView(v));
  });
});
