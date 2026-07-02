/** @relstack pure */
/**
 * Behavior-preserving refactor (AC-5 corpus): event names extracted to
 * constants, switch replaced by early-return guards, helper inlined.
 */
import type { Envelope } from "@relstack/core/envelope";
import type { Materializer, PureZoneModule } from "@relstack/core/pure-zone";
import { handlers } from "../../src/pure/handlers.ts";
import { invariants } from "../../src/pure/invariants.ts";
import { chatEvents, chatUpcasters } from "../../src/pure/schemas.ts";
import type { ChatState } from "../../src/pure/state.ts";

const CHANNEL_CREATED = "ChannelCreated";
const MESSAGE_SENT = "MessageSent";
const MESSAGE_EDITED = "MessageEdited";
const REACTION_ADDED = "ReactionAdded";
const LINK_PREVIEW_ADDED = "LinkPreviewAdded";

const materializer: Materializer<ChatState> = {
  init: () => ({ channels: {}, messages: {} }),
  apply(state, e: Envelope): ChatState {
    const name = e.schema.name;

    if (name === CHANNEL_CREATED) {
      const p = e.payload as { channelId: string; name: string };
      return { ...state, channels: { ...state.channels, [p.channelId]: { name: p.name } } };
    }

    if (name === MESSAGE_SENT) {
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

    if (name !== MESSAGE_EDITED && name !== REACTION_ADDED && name !== LINK_PREVIEW_ADDED) {
      return state;
    }
    const { messageId } = e.payload as { messageId: string };
    const m = state.messages[messageId];
    if (!m) return state;

    if (name === MESSAGE_EDITED) {
      const p = e.payload as { text: string };
      return {
        ...state,
        messages: { ...state.messages, [messageId]: { ...m, text: p.text, edits: m.edits + 1 } },
      };
    }
    if (name === REACTION_ADDED) {
      const p = e.payload as { emoji: string };
      return {
        ...state,
        messages: {
          ...state.messages,
          [messageId]: {
            ...m,
            reactions: { ...m.reactions, [p.emoji]: (m.reactions[p.emoji] ?? 0) + 1 },
          },
        },
      };
    }
    const p = e.payload as { url: string; title: string };
    return {
      ...state,
      messages: {
        ...state.messages,
        [messageId]: { ...m, preview: { url: p.url, title: p.title } },
      },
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
