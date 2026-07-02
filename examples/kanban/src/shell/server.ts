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
import { serializeRel } from "@relstack/core/envelope";
import { makeKanbanApp } from "./app.ts";

const app = makeKanbanApp(`kanban-live-${process.pid}`);
const port = Number(process.env.PORT ?? 4001);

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

createServer(async (req, res) => {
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
    send(500, { error: String(err) });
  }
}).listen(port, () => {
  console.log(`kanban REST shell listening on http://localhost:${port}`);
});
