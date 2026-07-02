/** @relstack pure */
/**
 * Seeded interleaving-dependent mutation (D4 flavor): reaction counts become
 * idempotent — a second reaction with the same emoji sets the count to 1
 * instead of accumulating. Identical to base on any history where each emoji
 * is reacted at most once per message; diverges on the duplicate reactions
 * produced by the offline-conflict episodes.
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
      if (e.schema.name === "ReactionAdded") {
        const p = e.payload as { messageId: string; emoji: string };
        const m = state.messages[p.messageId];
        if (!m) return state;
        return {
          ...state,
          messages: {
            ...state.messages,
            [p.messageId]: { ...m, reactions: { ...m.reactions, [p.emoji]: 1 } }, // <- mutation
          },
        };
      }
      return baseMaterializer.apply(state, e);
    },
  },
};

export default chat;
