/**
 * Minimal web shell for the chat example.
 *
 *   tsx examples/chat/src/shell/server.ts   # http://localhost:4002
 *
 * The browser is a thin impure shell: it posts commands and polls the
 * materialized state. Each browser session acts through a per-author client
 * store that syncs immediately; the server attaches link previews.
 */
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { serializeRel } from "@relstack/core/envelope";
import { ChatApp } from "./app.ts";

const app = new ChatApp(`chat-live-${process.pid}`);
const port = Number(process.env.PORT ?? 4002);

const anna = app.client("anna-phone");
anna.commit("ChannelCreated", { channelId: "general", name: "General" });
app.syncAll();

function readBody(req: import("node:http").IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let data = "";
    req.on("data", (chunk: Buffer) => (data += chunk.toString("utf8")));
    req.on("end", () => resolve(data ? JSON.parse(data) : {}));
    req.on("error", reject);
  });
}

createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", "http://localhost");
  const send = (status: number, body: unknown, type = "application/json") => {
    res.writeHead(status, { "content-type": type });
    res.end(type === "application/json" ? JSON.stringify(body) : String(body));
  };
  try {
    if (req.method === "GET" && url.pathname === "/") {
      return send(200, readFileSync(join(import.meta.dirname, "../../web/index.html"), "utf8"), "text/html");
    }
    if (req.method === "GET" && url.pathname === "/state") {
      const client = app.client("anna-phone");
      client.sync(app.sync);
      return send(200, client.state());
    }
    if (req.method === "GET" && url.pathname === "/history") {
      return send(200, serializeRel(app.recorder.merged()), "application/x-ndjson");
    }
    if (req.method === "POST" && url.pathname === "/message") {
      const body = (await readBody(req)) as {
        author: string;
        channelId: string;
        text: string;
        messageId: string;
      };
      const client = app.client(`${body.author}-web`);
      client.commit("MessageSent", {
        messageId: body.messageId,
        channelId: body.channelId,
        author: body.author,
        text: body.text,
        replyTo: null,
      });
      client.sync(app.sync);
      await app.processLinkPreviews();
      client.sync(app.sync);
      return send(200, { ok: true });
    }
    send(404, { error: "not-found" });
  } catch (err) {
    send(500, { error: String(err) });
  }
}).listen(port, () => {
  console.log(`chat shell listening on http://localhost:${port}`);
});
