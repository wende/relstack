/**
 * Generates the chat reference history: three clients (anna's phone, ben's
 * laptop, cara's tablet), two channels, ~400 rounds of conversation with
 * rotating sync order, link messages that trigger server-side preview
 * invocations, and three offline-conflict episodes — concurrent edits of the
 * same message and duplicate reactions, converged by rebase. These episodes
 * are the interleavings that make the seeded chat mutations detectable only
 * through replay (D4's flavor).
 *
 * Also captures the production state (a fully synced client's fold) as a
 * fixture for AC-11: replay must reproduce exactly what production reached.
 *
 *   tsx examples/chat/scenario.ts
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { canonicalJson, stateHash } from "@relstack/core/canonical";
import { ChatApp } from "./src/shell/app.ts";

const PHRASES = [
  "did you see the deploy",
  "lunch at noon?",
  "the build is green again",
  "reviewing the spec now",
  "who owns the flaky test",
  "let's cut the release",
  "notes from standup",
  "can someone pair on this",
  "found the memory leak",
  "shipping the fix",
];

export async function runScenario() {
  const app = new ChatApp("chat-reference");
  const anna = app.client("anna-phone");
  const ben = app.client("ben-laptop");
  const cara = app.client("cara-tablet");
  const roster = [
    { store: anna, author: "anna" },
    { store: ben, author: "ben" },
    { store: cara, author: "cara" },
  ];

  anna.commit("ChannelCreated", { channelId: "general", name: "General" });
  anna.commit("ChannelCreated", { channelId: "random", name: "Random" });
  app.syncAll();

  let msgNo = 0;
  const messageIds: string[] = [];

  for (let round = 0; round < 400; round++) {
    for (const { store, author } of roster) {
      const messageId = `m-${msgNo}`;
      const channelId = msgNo % 5 === 0 ? "random" : "general";
      const link = msgNo % 12 === 0 ? ` https://example.com/docs/${msgNo}` : "";
      store.commit("MessageSent", {
        messageId,
        channelId,
        author,
        text: `${PHRASES[msgNo % PHRASES.length]!} (#${msgNo})${link}`,
        replyTo: msgNo % 9 === 0 && messageIds.length > 0 ? messageIds[msgNo % messageIds.length]! : null,
      });
      messageIds.push(messageId);
      msgNo++;
    }

    // Reactions every 4th round, edits (single, own message) every 7th.
    if (round % 4 === 0) {
      const target = messageIds[(round * 7) % messageIds.length]!;
      ben.commit("ReactionAdded", { messageId: target, emoji: "👍", author: "ben" });
      if (round % 8 === 0) {
        cara.commit("ReactionAdded", { messageId: target, emoji: "🎉", author: "cara" });
      }
    }
    if (round % 7 === 0) {
      const own = `m-${msgNo - 3}`; // anna's message from this round, edited once only
      anna.commit("MessageEdited", { messageId: own, editor: "anna", text: `${PHRASES[round % PHRASES.length]!} (edited)` });
    }

    // Offline-conflict episodes: anna and ben diverge on the same message,
    // then the rebase converges them in sync-arrival order.
    if (round === 100 || round === 200 || round === 300) {
      const target = messageIds[round * 2]!;
      anna.commit("MessageEdited", { messageId: target, editor: "anna", text: `resolved by anna @${round}` });
      anna.commit("ReactionAdded", { messageId: target, emoji: "🔥", author: "anna" });
      ben.commit("MessageEdited", { messageId: target, editor: "ben", text: `resolved by ben @${round}` });
      ben.commit("ReactionAdded", { messageId: target, emoji: "🔥", author: "ben" });
      // ben reaches the sequencer first on 100/300, anna on 200.
      app.syncAll(round === 200 ? ["anna-phone", "ben-laptop", "cara-tablet"] : ["ben-laptop", "anna-phone", "cara-tablet"]);
    }

    // Rotating sync order each round: different interleavings, same convergence.
    const orders = [
      ["anna-phone", "ben-laptop", "cara-tablet"],
      ["cara-tablet", "anna-phone", "ben-laptop"],
      ["ben-laptop", "cara-tablet", "anna-phone"],
    ] as const;
    app.syncAll(orders[round % 3]!);

    // The server notices link messages after sync and attaches previews.
    if (round % 25 === 24) await app.processLinkPreviews();
  }

  await app.processLinkPreviews();
  app.syncAll();
  return app;
}

const isMain = process.argv[1] && import.meta.url.endsWith(process.argv[1].split("/").pop()!);
if (isMain) {
  const app = await runScenario();
  const dir = join(import.meta.dirname, "history");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "reference.rel"), app.recorder.toRel());

  // AC-11 fixture: what production actually reached, from a fully synced client.
  const production = app.client("anna-phone").state();
  const fixtures = join(import.meta.dirname, "fixtures");
  mkdirSync(fixtures, { recursive: true });
  writeFileSync(join(fixtures, "production-state.json"), canonicalJson(production) + "\n");
  console.log(
    `chat reference history: ${app.recorder.size} events, production state hash ${stateHash(production)}`,
  );
}
