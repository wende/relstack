/** @relstack pure */
/**
 * Seeded interleaving-dependent mutation (D4 flavor): edit conflict
 * resolution flips from last-writer-wins to first-writer-wins — an edit of
 * an already-edited message is silently dropped.
 *
 * On histories where every message is edited at most once (the happy path a
 * unit test exercises) this is indistinguishable from the base module. The
 * reference history's offline-conflict episodes contain concurrent edits of
 * the same message converged by rebase — only replay of that recorded
 * interleaving exposes the change.
 */
import type { Envelope } from "@relstack/core/envelope";
import type { PureZoneModule } from "@relstack/core/pure-zone";
import base from "../../src/pure/index.ts";
import { materializer as baseMaterializer } from "../../src/pure/materializer.ts";
import type { ChatState } from "../../src/pure/state.ts";

const chat: PureZoneModule<ChatState> = {
  ...(base as PureZoneModule<ChatState>),
  materializer: {
    init: baseMaterializer.init,
    apply(state, e: Envelope): ChatState {
      if (e.schema.name === "MessageEdited") {
        const p = e.payload as { messageId: string; text: string };
        const m = state.messages[p.messageId];
        if (!m) return state;
        if (m.edits > 0) return state; // <- mutation: first edit wins
        return {
          ...state,
          messages: { ...state.messages, [p.messageId]: { ...m, text: p.text, edits: m.edits + 1 } },
        };
      }
      return baseMaterializer.apply(state, e);
    },
  },
};

export default chat;
