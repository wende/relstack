/** @relstack pure */
import type { Envelope } from "@relstack/core/envelope";
import type { Materializer } from "@relstack/core/pure-zone";
import type { KanbanState } from "./state.ts";

export const materializer: Materializer<KanbanState> = {
  init: () => ({ boards: {}, columns: {}, cards: {} }),

  apply(state, e: Envelope): KanbanState {
    switch (e.schema.name) {
      case "BoardCreated": {
        const p = e.payload as { boardId: string; name: string };
        return { ...state, boards: { ...state.boards, [p.boardId]: { name: p.name } } };
      }
      case "ColumnAdded": {
        const p = e.payload as { boardId: string; columnId: string; name: string; wipLimit: number };
        return {
          ...state,
          columns: {
            ...state.columns,
            [p.columnId]: { boardId: p.boardId, name: p.name, wipLimit: p.wipLimit },
          },
        };
      }
      case "CardCreated": {
        const p = e.payload as {
          cardId: string;
          boardId: string;
          columnId: string;
          title: string;
          coverColor: string;
        };
        return {
          ...state,
          cards: {
            ...state.cards,
            [p.cardId]: {
              boardId: p.boardId,
              columnId: p.columnId,
              title: p.title,
              coverColor: p.coverColor,
              archived: false,
            },
          },
        };
      }
      case "CardMoved": {
        const p = e.payload as { cardId: string; toColumnId: string };
        const card = state.cards[p.cardId];
        if (!card) return state;
        return {
          ...state,
          cards: { ...state.cards, [p.cardId]: { ...card, columnId: p.toColumnId } },
        };
      }
      case "CardRecolored": {
        const p = e.payload as { cardId: string; coverColor: string };
        const card = state.cards[p.cardId];
        if (!card) return state;
        return {
          ...state,
          cards: { ...state.cards, [p.cardId]: { ...card, coverColor: p.coverColor } },
        };
      }
      case "CardArchived": {
        const p = e.payload as { cardId: string };
        const card = state.cards[p.cardId];
        if (!card) return state;
        return {
          ...state,
          cards: { ...state.cards, [p.cardId]: { ...card, archived: true } },
        };
      }
      default:
        return state;
    }
  },
};
