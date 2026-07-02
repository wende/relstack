/** @relstack pure */

export interface BoardRow {
  name: string;
}

export interface ColumnRow {
  boardId: string;
  name: string;
  wipLimit: number;
}

export interface CardRow {
  boardId: string;
  columnId: string;
  title: string;
  coverColor: string;
  archived: boolean;
}

export interface KanbanState {
  boards: Record<string, BoardRow>;
  columns: Record<string, ColumnRow>;
  cards: Record<string, CardRow>;
}

export function activeCount(state: KanbanState, columnId: string): number {
  return Object.values(state.cards).filter((c) => c.columnId === columnId && !c.archived).length;
}
