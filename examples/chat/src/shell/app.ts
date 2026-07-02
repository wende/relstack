/**
 * The impure shell for the chat example: a sync server (the causal spine),
 * any number of client stores, and a server runtime whose emitted events
 * land in the same sync log the clients rebase on. The preview service is
 * the external world, behind a recorded boundary.
 */
import { createHash } from "node:crypto";
import { HistoryRecorder } from "@relstack/core/boundary";
import { ClientStore, SyncServer } from "@relstack/core/client-log";
import { createIdGen } from "@relstack/core/envelope";
import { makeRegistry } from "@relstack/core/pure-zone";
import { ServerRuntime, type BoundaryServices } from "@relstack/core/server-journal";
import chat from "../pure/index.ts";
import type { ChatState } from "../pure/state.ts";

/** Deterministic fake of the external link-preview service. */
export const previewService: BoundaryServices[string] = (request) => {
  const { url } = request as { url: string };
  const tag = createHash("sha256").update(url).digest("hex").slice(0, 6);
  return { title: `Preview ${tag} — ${url.replace(/^https?:\/\//, "").slice(0, 40)}` };
};

const URL_RE = /https?:\/\/[^\s]+/;

export class ChatApp {
  readonly registry = makeRegistry(chat);
  readonly sync = new SyncServer();
  readonly runtime: ServerRuntime;
  readonly recorder = new HistoryRecorder();
  private readonly clients = new Map<string, ClientStore<ChatState>>();
  private readonly previewed = new Set<string>();

  constructor(seed = "chat") {
    this.runtime = new ServerRuntime({
      origin: "server:chat",
      registry: this.registry,
      idGen: createIdGen(`${seed}-server`),
      services: { preview: previewService },
      emitTo: this.sync,
    });
    this.recorder.tapSyncServer(this.sync);
    this.recorder.tapServerRuntime(this.runtime);
  }

  client(id: string): ClientStore<ChatState> {
    let c = this.clients.get(id);
    if (!c) {
      c = new ClientStore<ChatState>(id, this.registry, chat.materializer, createIdGen(`chat-${id}`));
      this.clients.set(id, c);
    }
    return c;
  }

  syncAll(order?: readonly string[]): void {
    const ids = order ?? [...this.clients.keys()].sort();
    for (const id of ids) this.client(id).sync(this.sync);
    // Second pass so everyone sees events pushed by later clients in the order.
    for (const id of ids) this.client(id).sync(this.sync);
  }

  /** Server-side reaction to synced messages: attach previews to link messages. */
  async processLinkPreviews(): Promise<number> {
    let count = 0;
    for (const e of this.sync.log) {
      if (e.schema.name !== "MessageSent") continue;
      const p = e.payload as { messageId: string; text: string };
      if (this.previewed.has(p.messageId)) continue;
      const url = p.text.match(URL_RE)?.[0];
      if (!url) continue;
      this.previewed.add(p.messageId);
      await this.runtime.invoke("linkPreview", chat.handlers!.linkPreview!, {
        messageId: p.messageId,
        url,
      });
      count++;
    }
    return count;
  }
}
