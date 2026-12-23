import { test, expect } from "bun:test";
import { backoffDelay, isHeartbeatOverdue, shouldTryReload } from "../src/reconnectPolicy";

test("backoff doubles from 500ms and caps at 10s", () => {
  expect([0, 1, 2, 3, 4, 5, 6, 50, 5000].map(backoffDelay)).toEqual([
    500, 1000, 2000, 4000, 8000, 10000, 10000, 10000, 10000,
  ]);
});

test("heartbeat overdue only when a ping is unanswered for 5s", () => {
  expect(isHeartbeatOverdue(null, 0, 99_999)).toBe(false);
  expect(isHeartbeatOverdue(1000, 500, 5999)).toBe(false);
  expect(isHeartbeatOverdue(1000, 500, 6000)).toBe(true);
  expect(isHeartbeatOverdue(1000, 1200, 9000)).toBe(false); // message arrived after ping
});

test("reload backstop only after 120s disconnected", () => {
  expect(shouldTryReload(null, 1e9)).toBe(false);
  expect(shouldTryReload(0, 119_999)).toBe(false);
  expect(shouldTryReload(0, 120_000)).toBe(true);
});
