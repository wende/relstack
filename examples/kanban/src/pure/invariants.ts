/** @relstack pure */
import type { Invariant } from "@relstack/core/schema";
import { activeCount, type KanbanState } from "./state.ts";

export const invariants: Invariant[] = [
  {
    id: "KB-I1",
    description: "every card references an existing column",
    check: ({ state }) => {
      const s = state as KanbanState;
      return Object.entries(s.cards)
        .filter(([, card]) => !s.columns[card.columnId])
        .map(([id, card]) => `card ${id} references missing column ${card.columnId}`);
    },
  },
  {
    id: "KB-I2",
    description: "no column ever holds more active cards than its WIP limit",
    check: ({ state }) => {
      const s = state as KanbanState;
      return Object.entries(s.columns)
        .filter(([columnId, col]) => activeCount(s, columnId) > col.wipLimit)
        .map(
          ([columnId, col]) =>
            `column ${columnId} holds ${activeCount(s, columnId)} active cards, limit ${col.wipLimit}`,
        );
    },
  },
  {
    id: "KB-I3",
    description: "no card event without a prior CardCreated for the same card",
    check: ({ events }) => {
      const created = new Set<string>();
      const violations: string[] = [];
      for (const e of events) {
        const p = e.payload as { cardId?: string };
        if (e.schema.name === "CardCreated" && p.cardId) created.add(p.cardId);
        else if (
          ["CardMoved", "CardRecolored", "CardArchived"].includes(e.schema.name) &&
          p.cardId &&
          !created.has(p.cardId)
        ) {
          violations.push(`${e.schema.name} for ${p.cardId} without prior CardCreated`);
        }
      }
      return violations;
    },
  },
];
