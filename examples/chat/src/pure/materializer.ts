/** @relstack pure */
import type { Envelope } from "@relstack/core/envelope";
import type { Materializer } from "@relstack/core/pure-zone";
import type { ChatState, MessageRow } from "./state.ts";

function withMessage(
  state: ChatState,
  messageId: string,
  patch: (m: MessageRow) => MessageRow,
): ChatState {
  const message = state.messages[messageId];
  if (!message) return state;
  return { ...state, messages: { ...state.messages, [messageId]: patch(message) } };
}

export const materializer: Materializer<ChatState> = {
  init: () => ({ channels: {}, messages: {} }),

  apply(state, e: Envelope): ChatState {
    switch (e.schema.name) {
      case "ChannelCreated": {
        const p = e.payload as { channelId: string; name: string };
        return { ...state, channels: { ...state.channels, [p.channelId]: { name: p.name } } };
      }
      case "MessageSent": {
        const p = e.payload as {
          messageId: string;
          channelId: string;
          author: string;
          text: string;
          replyTo: string | null;
        };
        return {
          ...state,
          messages: {
            ...state.messages,
            [p.messageId]: {
              channelId: p.channelId,
              author: p.author,
              text: p.text,
              replyTo: p.replyTo,
              edits: 0,
              reactions: {},
              preview: null,
            },
          },
        };
      }
      case "MessageEdited": {
        // Last-writer-wins in causal order: every edit lands.
        const p = e.payload as { messageId: string; text: string };
        return withMessage(state, p.messageId, (m) => ({ ...m, text: p.text, edits: m.edits + 1 }));
      }
      case "ReactionAdded": {
        // Counts accumulate: reacting twice counts twice.
        const p = e.payload as { messageId: string; emoji: string };
        return withMessage(state, p.messageId, (m) => ({
          ...m,
          reactions: { ...m.reactions, [p.emoji]: (m.reactions[p.emoji] ?? 0) + 1 },
        }));
      }
      case "LinkPreviewAdded": {
        const p = e.payload as { messageId: string; url: string; title: string };
        return withMessage(state, p.messageId, (m) => ({
          ...m,
          preview: { url: p.url, title: p.title },
        }));
      }
      default:
        return state;
    }
  },
};
