/** @relstack pure */
/**
 * Behavior-preserving refactor (AC-5 corpus, "renames + reordering"): every
 * local identifier renamed, declarations reordered, formatting changed.
 * Nothing observable may change.
 */
import type { Envelope } from "@relstack/core/envelope";
import type { Materializer, PureZoneModule } from "@relstack/core/pure-zone";
import { handlers } from "../../src/pure/handlers.ts";
import { invariants } from "../../src/pure/invariants.ts";
import { kanbanEvents } from "../../src/pure/schemas.ts";
import type { KanbanState } from "../../src/pure/state.ts";

const boardMaterializer: Materializer<KanbanState> = {
  init: () => ({ boards: {}, columns: {}, cards: {} }),
  apply(snapshot, envelope: Envelope): KanbanState {
    const kind = envelope.schema.name;
    const body: unknown = envelope.payload;

    if (kind === "BoardCreated") {
      const { boardId, name } = body as { boardId: string; name: string };
      return { ...snapshot, boards: { ...snapshot.boards, [boardId]: { name } } };
    }
    if (kind === "ColumnAdded") {
      const { boardId, columnId, name, wipLimit } = body as {
        boardId: string;
        columnId: string;
        name: string;
        wipLimit: number;
      };
      return {
        ...snapshot,
        columns: { ...snapshot.columns, [columnId]: { boardId, name, wipLimit } },
      };
    }
    if (kind === "CardCreated") {
      const { cardId, boardId, columnId, title, coverColor } = body as {
        cardId: string;
        boardId: string;
        columnId: string;
        title: string;
        coverColor: string;
      };
      return {
        ...snapshot,
        cards: {
          ...snapshot.cards,
          [cardId]: { boardId, columnId, title, coverColor, archived: false },
        },
      };
    }
    if (kind === "CardMoved" || kind === "CardRecolored" || kind === "CardArchived") {
      const { cardId } = body as { cardId: string };
      const existing = snapshot.cards[cardId];
      if (!existing) return snapshot;
      const updated =
        kind === "CardMoved"
          ? { ...existing, columnId: (body as { toColumnId: string }).toColumnId }
          : kind === "CardRecolored"
            ? { ...existing, coverColor: (body as { coverColor: string }).coverColor }
            : { ...existing, archived: true };
      return { ...snapshot, cards: { ...snapshot.cards, [cardId]: updated } };
    }
    return snapshot;
  },
};

const kanban: PureZoneModule<KanbanState> = {
  name: "kanban",
  island: "server",
  events: kanbanEvents,
  materializer: boardMaterializer,
  handlers,
  invariants,
};

export default kanban;
