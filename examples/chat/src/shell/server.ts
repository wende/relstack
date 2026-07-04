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
import { fileURLToPath } from "node:url";
import { serializeRel } from "@relstack/core/envelope";
import { openTimeline, summarizeEvent, type StateHandle, type Timeline } from "@relstack/replay";
import chat from "../pure/index.ts";
import { ChatApp } from "./app.ts";

function readBody(req: import("node:http").IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let data = "";
    req.on("data", (chunk: Buffer) => (data += chunk.toString("utf8")));
    req.on("end", () => resolve(data ? JSON.parse(data) : {}));
    req.on("error", reject);
  });
}

export function createSeededChatApp(seed = `chat-live-${process.pid}`): ChatApp {
  const app = new ChatApp(seed);
  const anna = app.client("anna-phone");
  anna.commit("ChannelCreated", { channelId: "general", name: "General" });
  app.syncAll();
  return app;
}

export function createChatHttpServer(app = createSeededChatApp()): import("node:http").Server {
  // The log is append-only, so its length keys a reusable timeline; reuse
  // keeps the timeline's forward-stepping memo alive across requests.
  let cached: { head: number; timeline: Timeline<unknown> } | null = null;
  const timelineFor = (history: Parameters<typeof openTimeline>[0]): Timeline<unknown> => {
    if (!cached || cached.head !== history.length) {
      cached = { head: history.length, timeline: openTimeline(history, chat) };
    }
    return cached.timeline;
  };
  return createServer(async (req, res) => {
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
  const port = Number(process.env.PORT ?? 4002);
  createChatHttpServer().listen(port, () => {
    console.log(`chat shell listening on http://localhost:${port}`);
  });
}
