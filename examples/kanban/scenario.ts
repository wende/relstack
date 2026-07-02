/**
 * Generates the reference history for the kanban example: two boards, ~60
 * cards, moves (including WIP-limit rejections at exactly the limit — the
 * interleaving the mutation corpus needs), recolors (every Z-titled card is
 * recolored, which is what makes the AC-7 cover-color mutation invisible in
 * final state), archives, and rejected operations. Deterministic ids; the
 * committed .rel file is bit-reproducible.
 *
 *   tsx examples/kanban/scenario.ts
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { makeKanbanApp } from "./src/shell/app.ts";

export async function runScenario() {
  const app = makeKanbanApp("kanban-reference");

  await app.createBoard({
    boardId: "b-launch",
    name: "Product Launch",
    columns: [
      { columnId: "todo", name: "To do", wipLimit: 40 },
      { columnId: "doing", name: "Doing", wipLimit: 3 },
      { columnId: "review", name: "Review", wipLimit: 2 },
      { columnId: "done", name: "Done", wipLimit: 100 },
    ],
  });
  await app.createBoard({
    boardId: "b-ops",
    name: "Operations",
    columns: [
      { columnId: "ops-in", name: "Inbox", wipLimit: 20 },
      { columnId: "ops-out", name: "Handled", wipLimit: 100 },
    ],
  });

  const titles = [
    "Design landing page", "Write API docs", "Zeta migration plan", "Fix login flake",
    "Load test checkout", "Zulu rollout checklist", "Refresh brand palette", "Ship onboarding",
    "Prune feature flags", "Rotate credentials", "Audit dependencies", "Tighten CSP",
    "Draft changelog", "Localize emails", "Benchmark cold start", "Dedupe analytics",
    "Harden webhooks", "Trim bundle size", "Document runbooks", "Polish empty states",
  ];

  // Create 40 cards on the launch board in todo (limit 40 — the 41st is rejected).
  for (let i = 0; i < 41; i++) {
    await app.createCard({
      cardId: `card-${i}`,
      boardId: "b-launch",
      columnId: "todo",
      title: `${titles[i % titles.length]!} #${i}`,
    });
  }
  // Ops cards.
  for (let i = 0; i < 12; i++) {
    await app.createCard({
      cardId: `ops-${i}`,
      boardId: "b-ops",
      columnId: "ops-in",
      title: `Ticket ${i}`,
    });
  }

  // Fill "doing" to its WIP limit of 3, then attempt a 4th move (rejected at
  // count == wipLimit: exactly the boundary the `<` vs `<=` mutation flips).
  for (let i = 0; i < 3; i++) await app.moveCard({ cardId: `card-${i}`, toColumnId: "doing" });
  await app.moveCard({ cardId: "card-3", toColumnId: "doing" }); // rejected: wip-limit

  // Drain one, then the previously rejected move succeeds.
  await app.moveCard({ cardId: "card-0", toColumnId: "review" });
  await app.moveCard({ cardId: "card-3", toColumnId: "doing" });

  // Review has limit 2: card-1 fits, card-2 is rejected while both sit in review.
  await app.moveCard({ cardId: "card-1", toColumnId: "review" });
  await app.moveCard({ cardId: "card-2", toColumnId: "review" }); // rejected: wip-limit
  await app.moveCard({ cardId: "card-0", toColumnId: "done" });
  await app.moveCard({ cardId: "card-2", toColumnId: "review" });

  // Recolor every Z-titled card (Zeta/Zulu appear twice each across 41 cards),
  // plus a few others — this overwrites their CardCreated cover colors.
  const state = app.state();
  const zCards = Object.entries(state.cards)
    .filter(([, c]) => c.title.startsWith("Z"))
    .map(([id]) => id)
    .sort();
  for (const cardId of zCards) await app.recolorCard({ cardId });
  await app.recolorCard({ cardId: "card-7" });
  await app.recolorCard({ cardId: "ops-3" });

  // Archive a handful; then exercise rejections on archived/missing cards.
  for (const cardId of ["card-30", "card-31", "ops-0", "ops-1"]) {
    await app.archiveCard({ cardId });
  }
  await app.moveCard({ cardId: "card-30", toColumnId: "done" }); // rejected: archived
  await app.archiveCard({ cardId: "card-30" }); // rejected: already archived
  await app.moveCard({ cardId: "ghost", toColumnId: "done" }); // rejected: no such card
  await app.createCard({ cardId: "c-bad", boardId: "b-launch", columnId: "nope", title: "Lost" }); // rejected

  // Ops flow: shuttle tickets to handled.
  for (let i = 2; i < 12; i++) await app.moveCard({ cardId: `ops-${i}`, toColumnId: "ops-out" });

  return app;
}

const isMain = process.argv[1] && import.meta.url.endsWith(process.argv[1].split("/").pop()!);
if (isMain) {
  const app = await runScenario();
  const dir = join(import.meta.dirname, "history");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "reference.rel"), app.recorder.toRel());
  const s = app.state();
  console.log(
    `kanban reference history: ${app.recorder.size} events, ${Object.keys(s.cards).length} cards`,
  );
}
