/**
 * Generates the pre-migration legacy history (AC-12): messages recorded with
 * MessageSent v1 (no replyTo). Current code replays it through the v1→v2
 * upcaster.
 *
 *   tsx examples/chat/scenario-v1.ts
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { HistoryRecorder } from "@relstack/core/boundary";
import { ClientStore, SyncServer } from "@relstack/core/client-log";
import { createIdGen } from "@relstack/core/envelope";
import { SchemaRegistry } from "@relstack/core/schema";
import chat from "./src/pure/index.ts";
import {
  ChannelCreated,
  MessageEdited,
  MessageSentV1,
  ReactionAdded,
} from "./src/pure/schemas.ts";

export function runLegacyScenario() {
  // The registry as it existed before the v2 migration: MessageSent's latest is v1.
  const legacyRegistry = new SchemaRegistry([ChannelCreated, MessageSentV1, MessageEdited, ReactionAdded]);
  const sync = new SyncServer();
  const recorder = new HistoryRecorder().tapSyncServer(sync);

  const anna = new ClientStore("anna-phone", legacyRegistry, chat.materializer, createIdGen("legacy-anna"));
  const ben = new ClientStore("ben-laptop", legacyRegistry, chat.materializer, createIdGen("legacy-ben"));

  anna.commit("ChannelCreated", { channelId: "general", name: "General" });
  anna.sync(sync);
  ben.sync(sync);

  for (let i = 0; i < 120; i++) {
    const store = i % 2 === 0 ? anna : ben;
    store.commit("MessageSent", {
      messageId: `legacy-${i}`,
      channelId: "general",
      author: i % 2 === 0 ? "anna" : "ben",
      text: `legacy message #${i}`,
    });
    if (i % 10 === 9) {
      anna.sync(sync);
      ben.sync(sync);
    }
  }
  anna.commit("MessageEdited", { messageId: "legacy-0", editor: "anna", text: "legacy message #0 (edited)" });
  ben.commit("ReactionAdded", { messageId: "legacy-1", emoji: "👍", author: "ben" });
  anna.sync(sync);
  ben.sync(sync);
  anna.sync(sync);
  return recorder;
}

const isMain = process.argv[1] && import.meta.url.endsWith(process.argv[1].split("/").pop()!);
if (isMain) {
  const recorder = runLegacyScenario();
  const dir = join(import.meta.dirname, "history");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "legacy-v1.rel"), recorder.toRel());
  console.log(`chat legacy v1 history: ${recorder.size} events`);
}
