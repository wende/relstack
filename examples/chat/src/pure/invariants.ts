/** @relstack pure */
import type { Invariant } from "@relstack/core/schema";
import type { ChatState } from "./state.ts";

export const invariants: Invariant[] = [
  {
    id: "CH-I1",
    description: "no message event without a prior MessageSent for the same message",
    check: ({ events }) => {
      const sent = new Set<string>();
      const violations: string[] = [];
      for (const e of events) {
        const p = e.payload as { messageId?: string };
        if (e.schema.name === "MessageSent" && p.messageId) sent.add(p.messageId);
        else if (
          ["MessageEdited", "ReactionAdded", "LinkPreviewAdded"].includes(e.schema.name) &&
          p.messageId &&
          !sent.has(p.messageId)
        ) {
          violations.push(`${e.schema.name} for ${p.messageId} before MessageSent`);
        }
      }
      return violations;
    },
  },
  {
    id: "CH-I2",
    description: "every message belongs to an existing channel",
    check: ({ state }) => {
      const s = state as ChatState;
      return Object.entries(s.messages)
        .filter(([, m]) => !s.channels[m.channelId])
        .map(([id, m]) => `message ${id} references missing channel ${m.channelId}`);
    },
  },
  {
    id: "CH-I3",
    description: "reaction counts are positive integers",
    check: ({ state }) => {
      const s = state as ChatState;
      const violations: string[] = [];
      for (const [id, m] of Object.entries(s.messages)) {
        for (const [emoji, count] of Object.entries(m.reactions)) {
          if (!Number.isInteger(count) || count < 1) {
            violations.push(`message ${id} has invalid count ${count} for ${emoji}`);
          }
        }
      }
      return violations;
    },
  },
];
