/** @relstack pure */
import type { Handler } from "@relstack/core/server-journal";

/**
 * The chat server island: when a synced message contains a link, the server
 * fetches a preview from the external preview service (recorded boundary)
 * and emits LinkPreviewAdded into the shared sync log.
 */
export const linkPreview: Handler = async (ctx) => {
  const input = ctx.input as { messageId: string; url: string };
  const preview = await ctx.call<{ title: string }>("preview", { url: input.url });
  ctx.emit("LinkPreviewAdded", {
    messageId: input.messageId,
    url: input.url,
    title: preview.title,
  });
  return { previewed: true, messageId: input.messageId };
};

export const handlers = { linkPreview };
