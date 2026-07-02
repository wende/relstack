/** @relstack pure */
/**
 * Seeded mutation (AC-4 corpus, "swapped order-dependence"): createBoard
 * emits ColumnAdded events in reverse order. Final state is identical
 * (columns are keyed), so only the boundary cross-check can see it —
 * emitted-event order is behavior too.
 */
import type { PureZoneModule } from "@relstack/core/pure-zone";
import type { Handler } from "@relstack/core/server-journal";
import base from "../../src/pure/index.ts";
import type { KanbanState } from "../../src/pure/state.ts";

const createBoard: Handler = (ctx) => {
  const input = ctx.input as {
    boardId: string;
    name: string;
    columns: { columnId: string; name: string; wipLimit: number }[];
  };
  ctx.emit("BoardCreated", { boardId: input.boardId, name: input.name });
  for (const col of [...input.columns].reverse()) { // <- mutation
    ctx.emit("ColumnAdded", {
      boardId: input.boardId,
      columnId: col.columnId,
      name: col.name,
      wipLimit: col.wipLimit,
    });
  }
  return { created: true, boardId: input.boardId };
};

const kanban: PureZoneModule<KanbanState> = {
  ...(base as PureZoneModule<KanbanState>),
  handlers: { ...base.handlers, createBoard },
};

export default kanban;
