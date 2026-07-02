/** @relstack pure */
/**
 * Seeded server-side mutation (AC-4 corpus): the linkPreview handler
 * truncates preview titles to 20 characters. Caught at the boundary
 * cross-check (emitted LinkPreviewAdded differs) and in state.
 */
import type { PureZoneModule } from "@relstack/core/pure-zone";
import type { Handler } from "@relstack/core/server-journal";
import base from "../../src/pure/index.ts";
import type { ChatState } from "../../src/pure/state.ts";

const linkPreview: Handler = async (ctx) => {
  const input = ctx.input as { messageId: string; url: string };
  const preview = await ctx.call<{ title: string }>("preview", { url: input.url });
  ctx.emit("LinkPreviewAdded", {
    messageId: input.messageId,
    url: input.url,
    title: preview.title.slice(0, 20), // <- mutation
  });
  return { previewed: true, messageId: input.messageId };
};

const chat: PureZoneModule<ChatState> = {
  ...(base as PureZoneModule<ChatState>),
  handlers: { linkPreview },
};

export default chat;
