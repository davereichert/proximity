import { test, expect } from "bun:test";
import { formatDateTime } from "../src/formatDate";

test("formats as dd.mm.yyyy hh:mm in the given zone", () => {
  expect(formatDateTime("2026-12-23T13:32:00Z", "Europe/Zurich")).toBe("23.12.2026 14:32");
});

test("crosses midnight correctly in summer time", () => {
  expect(formatDateTime("2026-07-01T22:05:00Z", "Europe/Zurich")).toBe("02.07.2026 00:05");
});
