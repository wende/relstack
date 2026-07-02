/** @relstack pure */
/**
 * Seeded semantic mutation (AC-4 corpus): the WIP-limit comparison flips
 * from `>=` to `>`, allowing a column to reach limit+1. Unit tests that only
 * exercise obviously-full columns pass; the recorded history contains
 * operations at exactly count == wipLimit, so replay diverges.
 */
import type { PureZoneModule } from "@relstack/core/pure-zone";
import type { Handler } from "@relstack/core/server-journal";
import base from "../../src/pure/index.ts";
import type { CardInfo, ColumnInfo } from "../../src/pure/handlers.ts";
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
  if (input.column.count > input.column.wipLimit) return { error: "wip-limit" }; // <- mutation
  const palette = await ctx.call<{ color: string }>("palette", { seed: input.title });
  ctx.emit("CardCreated", {
    cardId: input.cardId,
    boardId: input.boardId,
    columnId: input.columnId,
    title: input.title,
    coverColor: palette.color,
  });
  return { created: true, cardId: input.cardId };
};

const moveCard: Handler = (ctx) => {
  const input = ctx.input as { cardId: string; toColumnId: string; card: CardInfo; target: ColumnInfo };
  if (!input.card.exists) return { error: "no-such-card" };
  if (input.card.archived) return { error: "card-archived" };
  if (!input.target.exists) return { error: "no-such-column" };
  if (input.card.columnId === input.toColumnId) return { error: "same-column" };
  if (input.target.count > input.target.wipLimit) return { error: "wip-limit" }; // <- mutation
  ctx.emit("CardMoved", { cardId: input.cardId, toColumnId: input.toColumnId });
  return { moved: true };
};

const kanban: PureZoneModule<KanbanState> = {
  ...base,
  handlers: { ...base.handlers, createCard, moveCard },
};

export default kanban;
