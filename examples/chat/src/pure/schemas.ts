/** @relstack pure */
import { Schema } from "effect";
import { defineEvent, type Upcaster } from "@relstack/core/schema";

export const ChannelCreated = defineEvent(
  "ChannelCreated",
  1,
  { channelId: Schema.String, name: Schema.String },
  "a chat channel exists",
);

/** v1 had no reply threading. Pre-migration histories carry this shape. */
export const MessageSentV1 = defineEvent(
  "MessageSent",
  1,
  {
    messageId: Schema.String,
    channelId: Schema.String,
    author: Schema.String,
    text: Schema.String,
  },
  "legacy message shape (no threading)",
);

export const MessageSentV2 = defineEvent(
  "MessageSent",
  2,
  {
    messageId: Schema.String,
    channelId: Schema.String,
    author: Schema.String,
    text: Schema.String,
    replyTo: Schema.NullOr(Schema.String),
  },
  "a message was posted, optionally as a threaded reply",
);

/** AC-12: the pure v1→v2 upcaster — itself lint-checked and sandbox-run. */
export const messageSentUpcaster: Upcaster = {
  event: "MessageSent",
  fromV: 1,
  description: "v2 adds replyTo; legacy messages are top-level (replyTo: null)",
  up: (payload) => ({ ...(payload as object), replyTo: null }),
};

export const MessageEdited = defineEvent(
  "MessageEdited",
  1,
  { messageId: Schema.String, editor: Schema.String, text: Schema.String },
  "a message's text was replaced; concurrent edits converge last-writer-wins in causal order",
);

export const ReactionAdded = defineEvent(
  "ReactionAdded",
  1,
  { messageId: Schema.String, emoji: Schema.String, author: Schema.String },
  "a reaction was added; counts accumulate per emoji",
);

export const LinkPreviewAdded = defineEvent(
  "LinkPreviewAdded",
  1,
  { messageId: Schema.String, url: Schema.String, title: Schema.String },
  "the server attached a link preview fetched from the preview service boundary",
);

export const chatEvents = [
  ChannelCreated,
  MessageSentV1,
  MessageSentV2,
  MessageEdited,
  ReactionAdded,
  LinkPreviewAdded,
];

export const chatUpcasters = [messageSentUpcaster];
