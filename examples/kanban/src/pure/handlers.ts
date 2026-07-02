/** @relstack pure */
import type { Handler } from "@relstack/core/server-journal";

/**
 * Handler inputs carry the state view the shell computed at request time
 * (column occupancy, card existence). The input is journaled with the
 * invocation, so replay is hermetic: validation replays against exactly the
 * facts production saw.
 */

export interface ColumnInfo {
  exists: boolean;
  wipLimit: number;
  count: number;
}

export interface CardInfo {
  exists: boolean;
  archived: boolean;
  columnId: string;
}

export const createBoard: Handler = (ctx) => {
  const input = ctx.input as {
    boardId: string;
    name: string;
    columns: { columnId: string; name: string; wipLimit: number }[];
  };
  ctx.emit("BoardCreated", { boardId: input.boardId, name: input.name });
  for (const col of input.columns) {
    ctx.emit("ColumnAdded", {
      boardId: input.boardId,
      columnId: col.columnId,
      name: col.name,
      wipLimit: col.wipLimit,
    });
  }
  return { created: true, boardId: input.boardId };
};

export const createCard: Handler = async (ctx) => {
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

  ctx.emit("CardCreated", {
    cardId: input.cardId,
    boardId: input.boardId,
    columnId: input.columnId,
    title: input.title,
    coverColor: palette.color,
  });
  return { created: true, cardId: input.cardId };
};

export const moveCard: Handler = (ctx) => {
  const input = ctx.input as { cardId: string; toColumnId: string; card: CardInfo; target: ColumnInfo };
  if (!input.card.exists) return { error: "no-such-card" };
  if (input.card.archived) return { error: "card-archived" };
  if (!input.target.exists) return { error: "no-such-column" };
  if (input.card.columnId === input.toColumnId) return { error: "same-column" };
  if (input.target.count >= input.target.wipLimit) return { error: "wip-limit" };

  ctx.emit("CardMoved", { cardId: input.cardId, toColumnId: input.toColumnId });
  return { moved: true };
};

export const recolorCard: Handler = async (ctx) => {
  const input = ctx.input as { cardId: string; card: CardInfo };
  if (!input.card.exists || input.card.archived) return { error: "no-such-card" };

  const palette = await ctx.call<{ color: string }>("palette", { seed: input.cardId });

  ctx.emit("CardRecolored", { cardId: input.cardId, coverColor: palette.color });
  return { recolored: true };
};

export const archiveCard: Handler = (ctx) => {
  const input = ctx.input as { cardId: string; card: CardInfo };
  if (!input.card.exists) return { error: "no-such-card" };
  if (input.card.archived) return { error: "already-archived" };
  ctx.emit("CardArchived", { cardId: input.cardId });
  return { archived: true };
};

export const handlers = { createBoard, createCard, moveCard, recolorCard, archiveCard };
