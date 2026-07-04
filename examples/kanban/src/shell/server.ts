/**
 * REST shell for the kanban board. Every inbound request is enveloped as a
 * boundary event before processing; handlers run journaled; state is always
 * the pure fold over the journal.
 *
 *   tsx examples/kanban/src/shell/server.ts   # listens on :4001
 *
 *   curl -s -X POST :4001/boards -d '{"boardId":"b1","name":"Launch","columns":[{"columnId":"todo","name":"To do","wipLimit":10},{"columnId":"doing","name":"Doing","wipLimit":3}]}'
 *   curl -s -X POST :4001/cards -d '{"cardId":"c1","boardId":"b1","columnId":"todo","title":"Ship it"}'
 *   curl -s -X POST :4001/cards/c1/move -d '{"toColumnId":"doing"}'
 *   curl -s :4001/boards/b1
 *   curl -s :4001/history > kanban.rel
 */
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { serializeRel } from "@relstack/core/envelope";
import { openTimeline, summarizeEvent, type StateHandle, type Timeline } from "@relstack/replay";
import kanban from "../pure/index.ts";
import { makeKanbanApp } from "./app.ts";

function readBody(req: import("node:http").IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let data = "";
    req.on("data", (chunk: Buffer) => (data += chunk.toString("utf8")));
    req.on("end", () => {
      try {
        resolve(data ? JSON.parse(data) : {});
      } catch (e) {
        reject(e);
      }
    });
    req.on("error", reject);
  });
}

export function createKanbanHttpServer(app = makeKanbanApp(`kanban-live-${process.pid}`)): import("node:http").Server {
  // The log is append-only, so its length keys a reusable timeline; reuse
  // keeps the timeline's forward-stepping memo alive across requests.
  let cached: { head: number; timeline: Timeline<unknown> } | null = null;
  const timelineFor = (history: Parameters<typeof openTimeline>[0]): Timeline<unknown> => {
    if (!cached || cached.head !== history.length) {
      cached = { head: history.length, timeline: openTimeline(history, kanban) };
    }
    return cached.timeline;
  };
  return createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    const send = (status: number, body: unknown, type = "application/json") => {
      res.writeHead(status, { "content-type": type });
      res.end(type === "application/json" ? JSON.stringify(body, null, 2) : String(body));
    };

    try {
      const body = req.method === "POST" ? await readBody(req) : {};
      if (req.method === "POST") {
        // L2 inbound recording: the request is an event before it is a computation.
        app.runtime.recordInbound("http", { method: req.method, path: url.pathname, body });
      }

      const moveMatch = url.pathname.match(/^\/cards\/([^/]+)\/move$/);
      const recolorMatch = url.pathname.match(/^\/cards\/([^/]+)\/recolor$/);
      const archiveMatch = url.pathname.match(/^\/cards\/([^/]+)\/archive$/);
      const boardMatch = url.pathname.match(/^\/boards\/([^/]+)$/);

      if (req.method === "GET" && url.pathname === "/") {
        return send(200, readFileSync(join(import.meta.dirname, "../../web/index.html"), "utf8"), "text/html");
      }
      if (req.method === "GET" && url.pathname === "/time-machine") {
        const timeline = timelineFor(app.recorder.merged());
        return send(200, { head: timeline.length, events: timeline.summaries() });
      }
      if (req.method === "GET" && url.pathname === "/time-machine/state") {
        const timeline = timelineFor(app.recorder.merged());
        const position = parsePosition(url, "position", timeline.length);
        return send(200, stateResponse(timeline, position));
      }
      if (req.method === "GET" && url.pathname === "/time-machine/diff") {
        const timeline = timelineFor(app.recorder.merged());
        const from = timeline.replayTo(parsePosition(url, "from", timeline.length));
        const to = timeline.replayTo(parsePosition(url, "to", timeline.length));
        return send(200, {
          from: handleMeta(timeline, from),
          to: handleMeta(timeline, to),
          deltas: timeline.diff(from, to),
        });
      }
      if (req.method === "POST" && url.pathname === "/boards") {
        return send(200, await app.createBoard(body as never));
      }
      if (req.method === "POST" && url.pathname === "/cards") {
        return send(200, await app.createCard(body as never));
      }
      if (req.method === "POST" && moveMatch) {
        return send(200, await app.moveCard({ cardId: moveMatch[1]!, ...(body as object) } as never));
      }
      if (req.method === "POST" && recolorMatch) {
        return send(200, await app.recolorCard({ cardId: recolorMatch[1]! }));
      }
      if (req.method === "POST" && archiveMatch) {
        return send(200, await app.archiveCard({ cardId: archiveMatch[1]! }));
      }
      if (req.method === "GET" && boardMatch) {
        const s = app.state();
        const boardId = boardMatch[1]!;
        if (!s.boards[boardId]) return send(404, { error: "no-such-board" });
        return send(200, {
          board: s.boards[boardId],
          columns: Object.fromEntries(
            Object.entries(s.columns).filter(([, c]) => c.boardId === boardId),
          ),
          cards: Object.fromEntries(
            Object.entries(s.cards).filter(([, c]) => c.boardId === boardId),
          ),
        });
      }
      if (req.method === "GET" && url.pathname === "/state") return send(200, app.state());
      if (req.method === "GET" && url.pathname === "/history") {
        return send(200, serializeRel(app.recorder.merged()), "application/x-ndjson");
      }
      send(404, { error: "not-found" });
    } catch (err) {
      const status = err instanceof RangeError ? 400 : 500;
      send(status, { error: String(err) });
    }
  });
}

function parsePosition(url: URL, name: string, head: number): number {
  const raw = url.searchParams.get(name);
  const position = raw === null ? NaN : Number(raw);
  if (!Number.isInteger(position) || position < 0 || position > head) {
    throw new RangeError(`${name} must be an integer from 0 to ${head}`);
  }
  return position;
}

function stateResponse<S>(timeline: Timeline<S>, handleOrPosition: StateHandle<S> | number): object {
  const handle =
    typeof handleOrPosition === "number" ? timeline.replayTo(handleOrPosition) : handleOrPosition;
  return {
    ...handleMeta(timeline, handle),
    state: handle.state,
    invariants: handle.invariants(),
  };
}

function handleMeta<S>(timeline: Timeline<S>, handle: StateHandle<S>): object {
  return {
    position: handle.position,
    head: timeline.length,
    hash: handle.hash,
    previousHash: handle.previousHash,
    changed: handle.changed,
    noStateChange: !handle.changed,
    event: handle.event ? summarizeEvent(handle.position, handle.event) : null,
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const port = Number(process.env.PORT ?? 4001);
  createKanbanHttpServer().listen(port, () => {
    console.log(`kanban REST shell listening on http://localhost:${port}`);
  });
}
