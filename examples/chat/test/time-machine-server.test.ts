import type { Server } from "node:http";
import { describe, expect, it } from "vitest";
import { createChatHttpServer, createSeededChatApp } from "../src/shell/server.ts";

describe("chat Time Machine endpoints", () => {
  it("serve replay state and diff without mutating history", async () => {
    const server = createChatHttpServer(createSeededChatApp("tm-chat-test"));
    const base = await listen(server);
    try {
      await post(`${base}/message`, {
        author: "anna",
        channelId: "general",
        text: "hello https://example.com",
        messageId: "tm-1",
      });

      const before = await text(`${base}/history`);
      const overview = await json<{ head: number; events: unknown[] }>(`${base}/time-machine`);
      expect(overview.head).toBeGreaterThan(0);
      expect(overview.events).toHaveLength(overview.head);

      const state = await json<{ position: number; head: number; hash: string; state: { messages: Record<string, unknown> } }>(
        `${base}/time-machine/state?position=${overview.head}`,
      );
      expect(state.position).toBe(overview.head);
      expect(state.hash).toMatch(/^[a-f0-9]{64}$/);
      expect(state.state.messages["tm-1"]).toBeDefined();

      const diff = await json<{ deltas: unknown[] }>(
        `${base}/time-machine/diff?from=0&to=${overview.head}`,
      );
      expect(diff.deltas.length).toBeGreaterThan(0);

      const invalid = await fetch(`${base}/time-machine/state?position=${overview.head + 1}`);
      expect(invalid.status).toBe(400);
      expect(await text(`${base}/history`)).toBe(before);
    } finally {
      await close(server);
    }
  });
});

async function listen(server: Server): Promise<string> {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("server did not bind to a TCP port");
  return `http://127.0.0.1:${address.port}`;
}

async function close(server: Server): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    server.close((err) => (err ? reject(err) : resolve()));
  });
}

async function post(url: string, body: unknown): Promise<void> {
  const res = await fetch(url, { method: "POST", body: JSON.stringify(body) });
  if (!res.ok) throw new Error(await res.text());
}

async function json<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(await res.text());
  return (await res.json()) as T;
}

async function text(url: string): Promise<string> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(await res.text());
  return res.text();
}
