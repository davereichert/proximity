// Test helper: a WebSocket client that queues parsed JSON messages.

export interface TestClient {
  ws: WebSocket;
  /** Resolves with the next message, or rejects after `timeoutMs`. */
  next(timeoutMs?: number): Promise<any>;
  /** Resolves true if no message arrives within `ms`. */
  silentFor(ms: number): Promise<boolean>;
  send(msg: unknown): void;
  close(): void;
}

export async function connect(port: number): Promise<TestClient> {
  const ws = new WebSocket(`ws://localhost:${port}/ws`);
  const queue: any[] = [];
  const waiters: ((msg: any) => void)[] = [];

  ws.addEventListener("message", (event) => {
    const msg = JSON.parse(String(event.data));
    const waiter = waiters.shift();
    if (waiter) waiter(msg);
    else queue.push(msg);
  });

  await new Promise<void>((resolve, reject) => {
    ws.addEventListener("open", () => resolve(), { once: true });
    ws.addEventListener("error", () => reject(new Error("ws error")), { once: true });
  });

  return {
    ws,
    next(timeoutMs = 2000) {
      if (queue.length > 0) return Promise.resolve(queue.shift());
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          const i = waiters.indexOf(waiter);
          if (i >= 0) waiters.splice(i, 1);
          reject(new Error("timed out waiting for message"));
        }, timeoutMs);
        const waiter = (msg: any) => {
          clearTimeout(timer);
          resolve(msg);
        };
        waiters.push(waiter);
      });
    },
    async silentFor(ms) {
      await Bun.sleep(ms);
      return queue.length === 0;
    },
    send(msg) {
      ws.send(typeof msg === "string" ? msg : JSON.stringify(msg));
    },
    close() {
      ws.close();
    },
  };
}
