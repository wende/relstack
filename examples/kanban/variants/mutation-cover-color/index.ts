/** @relstack pure */
/**
 * Seeded boundary mutation (AC-7): CardCreated cover colors are lowercased
 * for Z-titled cards. Every Z-titled card in the reference history is later
 * recolored, so the *final materialized state is identical* — only the
 * emitted event stream differs. The verifier must still catch it at the
 * boundary cross-check.
 */
import type { PureZoneModule } from "@relstack/core/pure-zone";
import type { Handler } from "@relstack/core/server-journal";
import base from "../../src/pure/index.ts";
import type { ColumnInfo } from "../../src/pure/handlers.ts";
import type { KanbanState } from "../../src/pure/state.ts";

const createCard: Handler = async (ctx) => {
  const input = ctx.input as {
    cardId: string;
    boardId: string;
    columnId: string;
    title: string;
    column: ColumnInfo;
  };
  if (!input.column.exists) return { error: "no-such-column" };
  if (input.column.count >= input.column.wipLimit) return { error: "wip-limit" };
  const palette = await ctx.call<{ color: string }>("palette", { seed: input.title });
  const coverColor = input.title.startsWith("Z") ? palette.color.toLowerCase() : palette.color; // <- mutation
  ctx.emit("CardCreated", {
    cardId: input.cardId,
    boardId: input.boardId,
    columnId: input.columnId,
    title: input.title,
    coverColor,
  });
  return { created: true, cardId: input.cardId };
};

const kanban: PureZoneModule<KanbanState> = {
  ...base,
  handlers: { ...base.handlers, createCard },
};

export default kanban;
