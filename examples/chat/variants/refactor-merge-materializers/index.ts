/** @relstack pure */
/**
 * Behavior-preserving refactor (D1/AC-5): the three near-duplicate
 * message-patching branches (edit, reaction, preview) are consolidated into
 * one table of patchers. Must verify EQUIVALENT.
 */
import type { Envelope } from "@relstack/core/envelope";
import type { Materializer, PureZoneModule } from "@relstack/core/pure-zone";
import { handlers } from "../../src/pure/handlers.ts";
import { invariants } from "../../src/pure/invariants.ts";
import { chatEvents, chatUpcasters } from "../../src/pure/schemas.ts";
import type { ChatState, MessageRow } from "../../src/pure/state.ts";

type MessagePatcher = (m: MessageRow, payload: never) => MessageRow;

const patchers: Record<string, MessagePatcher> = {
  MessageEdited: (m, p: { text: string }) => ({ ...m, text: p.text, edits: m.edits + 1 }),
  ReactionAdded: (m, p: { emoji: string }) => ({
    ...m,
    reactions: { ...m.reactions, [p.emoji]: (m.reactions[p.emoji] ?? 0) + 1 },
  }),
  LinkPreviewAdded: (m, p: { url: string; title: string }) => ({
    ...m,
    preview: { url: p.url, title: p.title },
  }),
};

const materializer: Materializer<ChatState> = {
  init: () => ({ channels: {}, messages: {} }),
  apply(state, e: Envelope): ChatState {
    if (e.schema.name === "ChannelCreated") {
      const p = e.payload as { channelId: string; name: string };
      return { ...state, channels: { ...state.channels, [p.channelId]: { name: p.name } } };
    }
    if (e.schema.name === "MessageSent") {
      const p = e.payload as {
        messageId: string;
        channelId: string;
        author: string;
        text: string;
        replyTo: string | null;
      };
      const row: MessageRow = {
        channelId: p.channelId,
        author: p.author,
        text: p.text,
        replyTo: p.replyTo,
        edits: 0,
        reactions: {},
        preview: null,
      };
      return { ...state, messages: { ...state.messages, [p.messageId]: row } };
    }
    const patcher = patchers[e.schema.name];
    if (!patcher) return state;
    const { messageId } = e.payload as { messageId: string };
    const message = state.messages[messageId];
    if (!message) return state;
    return {
      ...state,
      messages: { ...state.messages, [messageId]: patcher(message, e.payload as never) },
    };
  },
};

const chat: PureZoneModule<ChatState> = {
  name: "chat",
  island: "client",
  events: chatEvents,
  upcasters: chatUpcasters,
  materializer,
  handlers,
  invariants,
};

export default chat;
