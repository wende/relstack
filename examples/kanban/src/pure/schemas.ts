/** @relstack pure */
import { Schema } from "effect";
import { defineEvent } from "@relstack/core/schema";

export const BoardCreated = defineEvent(
  "BoardCreated",
  1,
  { boardId: Schema.String, name: Schema.String },
  "a kanban board exists",
);

export const ColumnAdded = defineEvent(
  "ColumnAdded",
  1,
  {
    boardId: Schema.String,
    columnId: Schema.String,
    name: Schema.String,
    wipLimit: Schema.Number,
  },
  "a column with a work-in-progress limit was added to a board",
);

export const CardCreated = defineEvent(
  "CardCreated",
  1,
  {
    cardId: Schema.String,
    boardId: Schema.String,
    columnId: Schema.String,
    title: Schema.String,
    coverColor: Schema.String,
  },
  "a card entered a column; its cover color came from the palette service boundary",
);

export const CardMoved = defineEvent(
  "CardMoved",
  1,
  { cardId: Schema.String, toColumnId: Schema.String },
  "a card moved to another column (WIP limit validated by the handler)",
);

export const CardRecolored = defineEvent(
  "CardRecolored",
  1,
  { cardId: Schema.String, coverColor: Schema.String },
  "a card got a fresh cover color from the palette service",
);

export const CardArchived = defineEvent(
  "CardArchived",
  1,
  { cardId: Schema.String },
  "a card left the board",
);

export const kanbanEvents = [
  BoardCreated,
  ColumnAdded,
  CardCreated,
  CardMoved,
  CardRecolored,
  CardArchived,
];
