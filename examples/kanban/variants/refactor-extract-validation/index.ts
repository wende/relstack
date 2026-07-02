/** @relstack pure */
/**
 * Behavior-preserving refactor (D1): move/create validation extracted into a
 * shared guard helper, materializer rewritten from a switch to a handler map.
 * `relstack verify` must report EQUIVALENT against the reference history.
 */
import type { Envelope } from "@relstack/core/envelope";
import type { Materializer, PureZoneModule } from "@relstack/core/pure-zone";
import type { Handler } from "@relstack/core/server-journal";
import type { CardInfo, ColumnInfo } from "../../src/pure/handlers.ts";
import { invariants } from "../../src/pure/invariants.ts";
import { kanbanEvents } from "../../src/pure/schemas.ts";
import type { CardRow, KanbanState } from "../../src/pure/state.ts";

type Apply = (state: KanbanState, payload: never) => KanbanState;

const patchCard = (
  state: KanbanState,
  cardId: string,
  patch: (card: CardRow) => CardRow,
): KanbanState => {
  const card = state.cards[cardId];
  if (!card) return state;
  return { ...state, cards: { ...state.cards, [cardId]: patch(card) } };
};

const applies: Record<string, Apply> = {
  BoardCreated: (s, p: { boardId: string; name: string }) => ({
    ...s,
    boards: { ...s.boards, [p.boardId]: { name: p.name } },
  }),
  ColumnAdded: (s, p: { boardId: string; columnId: string; name: string; wipLimit: number }) => ({
    ...s,
    columns: { ...s.columns, [p.columnId]: { boardId: p.boardId, name: p.name, wipLimit: p.wipLimit } },
  }),
  CardCreated: (s, p: { cardId: string; boardId: string; columnId: string; title: string; coverColor: string }) => ({
    ...s,
    cards: {
      ...s.cards,
      [p.cardId]: {
        boardId: p.boardId,
        columnId: p.columnId,
        title: p.title,
        coverColor: p.coverColor,
        archived: false,
      },
    },
  }),
  CardMoved: (s, p: { cardId: string; toColumnId: string }) =>
    patchCard(s, p.cardId, (c) => ({ ...c, columnId: p.toColumnId })),
  CardRecolored: (s, p: { cardId: string; coverColor: string }) =>
    patchCard(s, p.cardId, (c) => ({ ...c, coverColor: p.coverColor })),
  CardArchived: (s, p: { cardId: string }) => patchCard(s, p.cardId, (c) => ({ ...c, archived: true })),
};

const materializer: Materializer<KanbanState> = {
  init: () => ({ boards: {}, columns: {}, cards: {} }),
  apply: (state, e: Envelope) => (applies[e.schema.name] ?? ((s: KanbanState) => s))(state, e.payload as never),
};

/** Extracted guard: null when the operation may proceed, an error string otherwise. */
function guardTarget(target: ColumnInfo): string | null {
  if (!target.exists) return "no-such-column";
  if (target.count >= target.wipLimit) return "wip-limit";
  return null;
}

function guardCard(card: CardInfo): string | null {
  if (!card.exists) return "no-such-card";
  if (card.archived) return "card-archived";
  return null;
}

const createBoard: Handler = (ctx) => {
  const input = ctx.input as {
    boardId: string;
    name: string;
    columns: { columnId: string; name: string; wipLimit: number }[];
  };
  ctx.emit("BoardCreated", { boardId: input.boardId, name: input.name });
  input.columns.forEach((col) =>
    ctx.emit("ColumnAdded", { boardId: input.boardId, ...col }),
  );
  return { created: true, boardId: input.boardId };
};

const createCard: Handler = async (ctx) => {
  const input = ctx.input as {
    cardId: string;
    boardId: string;
    columnId: string;
    title: string;
    column: ColumnInfo;
  };
  const rejected = guardTarget(input.column);
  if (rejected) return { error: rejected };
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
  const cardProblem = guardCard(input.card);
  if (cardProblem) return { error: cardProblem };
  if (!input.target.exists) return { error: "no-such-column" };
  if (input.card.columnId === input.toColumnId) return { error: "same-column" };
  if (guardTarget(input.target)) return { error: guardTarget(input.target) };
  ctx.emit("CardMoved", { cardId: input.cardId, toColumnId: input.toColumnId });
  return { moved: true };
};

const recolorCard: Handler = async (ctx) => {
  const input = ctx.input as { cardId: string; card: CardInfo };
  if (guardCard(input.card)) return { error: "no-such-card" };
  const palette = await ctx.call<{ color: string }>("palette", { seed: input.cardId });
  ctx.emit("CardRecolored", { cardId: input.cardId, coverColor: palette.color });
  return { recolored: true };
};

const archiveCard: Handler = (ctx) => {
  const input = ctx.input as { cardId: string; card: CardInfo };
  if (!input.card.exists) return { error: "no-such-card" };
  if (input.card.archived) return { error: "already-archived" };
  ctx.emit("CardArchived", { cardId: input.cardId });
  return { archived: true };
};

const kanban: PureZoneModule<KanbanState> = {
  name: "kanban",
  island: "server",
  events: kanbanEvents,
  materializer,
  handlers: { createBoard, createCard, moveCard, recolorCard, archiveCard },
  invariants,
};

export default kanban;
