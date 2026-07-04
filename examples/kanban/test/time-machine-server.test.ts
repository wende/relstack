import type { Server } from "node:http";
import { describe, expect, it } from "vitest";
import { makeKanbanApp } from "../src/shell/app.ts";
import { createKanbanHttpServer } from "../src/shell/server.ts";

describe("kanban Time Machine endpoints", () => {
  it("serve replay state and diff without mutating history", async () => {
    const server = createKanbanHttpServer(makeKanbanApp("tm-kanban-test"));
    const base = await listen(server);
    try {
      await post(`${base}/boards`, {
        boardId: "b1",
        name: "Launch",
        columns: [
          { columnId: "todo", name: "To do", wipLimit: 10 },
          { columnId: "doing", name: "Doing", wipLimit: 3 },
        ],
      });
      await post(`${base}/cards`, { cardId: "c1", boardId: "b1", columnId: "todo", title: "Ship it" });
      await post(`${base}/cards/c1/recolor`);

      const before = await text(`${base}/history`);
      const overview = await json<{ head: number; events: unknown[] }>(`${base}/time-machine`);
      expect(overview.head).toBeGreaterThan(0);
      expect(overview.events).toHaveLength(overview.head);

      const state = await json<{ position: number; head: number; hash: string; state: { cards: Record<string, unknown> } }>(
        `${base}/time-machine/state?position=${overview.head}`,
      );
      expect(state.position).toBe(overview.head);
      expect(state.hash).toMatch(/^[a-f0-9]{64}$/);
      expect(state.state.cards.c1).toBeDefined();

      const diff = await json<{ deltas: unknown[] }>(
        `${base}/time-machine/diff?from=0&to=${overview.head}`,
      );
      expect(diff.deltas.length).toBeGreaterThan(0);

      const invalid = await fetch(`${base}/time-machine/diff?from=-1&to=${overview.head}`);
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

async function post(url: string, body: unknown = {}): Promise<void> {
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
