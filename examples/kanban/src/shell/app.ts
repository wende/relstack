/**
 * The impure shell: wires the pure zone into a live server runtime with a
 * boundary adapter for the external palette service, enriches handler inputs
 * with the state view at request time, and taps everything into a history.
 */
import { createHash } from "node:crypto";
import { HistoryRecorder } from "@relstack/core/boundary";
import { createIdGen, isDomainEvent, type Envelope } from "@relstack/core/envelope";
import { domainEvents, foldEvents, makeRegistry } from "@relstack/core/pure-zone";
import { ServerRuntime, type BoundaryServices } from "@relstack/core/server-journal";
import kanban from "../pure/index.ts";
import { activeCount, type KanbanState } from "../pure/state.ts";

/** The "external world": a deterministic fake palette service behind the L2 boundary. */
export const paletteService: BoundaryServices[string] = (request) => {
  const { seed } = request as { seed: string };
  const swatches = ["#1F6FEB", "#D29922", "#2EA043", "#DB61A2", "#F85149", "#8957E5"];
  const n = createHash("sha256").update(seed).digest()[0]!;
  return { color: swatches[n % swatches.length]! };
};

export interface KanbanApp {
  runtime: ServerRuntime;
  recorder: HistoryRecorder;
  state(): KanbanState;
  createBoard(input: {
    boardId: string;
    name: string;
    columns: { columnId: string; name: string; wipLimit: number }[];
  }): Promise<unknown>;
  createCard(input: { cardId: string; boardId: string; columnId: string; title: string }): Promise<unknown>;
  moveCard(input: { cardId: string; toColumnId: string }): Promise<unknown>;
  recolorCard(input: { cardId: string }): Promise<unknown>;
  archiveCard(input: { cardId: string }): Promise<unknown>;
}

export function makeKanbanApp(seed = "kanban"): KanbanApp {
  const registry = makeRegistry(kanban);
  const runtime = new ServerRuntime({
    origin: "server:kanban",
    registry,
    idGen: createIdGen(seed),
    services: { palette: paletteService },
  });
  const recorder = new HistoryRecorder().tapServerRuntime(runtime);

  const state = (): KanbanState =>
    foldEvents(
      kanban.materializer,
      domainEvents(runtime.journal.filter(isDomainEvent) as Envelope[], registry),
    );

  const columnInfo = (s: KanbanState, columnId: string) => {
    const col = s.columns[columnId];
    return {
      exists: col !== undefined,
      wipLimit: col?.wipLimit ?? 0,
      count: col ? activeCount(s, columnId) : 0,
    };
  };
  const cardInfo = (s: KanbanState, cardId: string) => {
    const card = s.cards[cardId];
    return {
      exists: card !== undefined,
      archived: card?.archived ?? false,
      columnId: card?.columnId ?? "",
    };
  };

  return {
    runtime,
    recorder,
    state,
    createBoard: (input) => runtime.invoke("createBoard", kanban.handlers!.createBoard!, input).then((r) => r.output),
    createCard: (input) => {
      const s = state();
      return runtime
        .invoke("createCard", kanban.handlers!.createCard!, {
          ...input,
          column: columnInfo(s, input.columnId),
        })
        .then((r) => r.output);
    },
    moveCard: (input) => {
      const s = state();
      return runtime
        .invoke("moveCard", kanban.handlers!.moveCard!, {
          ...input,
          card: cardInfo(s, input.cardId),
          target: columnInfo(s, input.toColumnId),
        })
        .then((r) => r.output);
    },
    recolorCard: (input) => {
      const s = state();
      return runtime
        .invoke("recolorCard", kanban.handlers!.recolorCard!, {
          ...input,
          card: cardInfo(s, input.cardId),
        })
        .then((r) => r.output);
    },
    archiveCard: (input) => {
      const s = state();
      return runtime
        .invoke("archiveCard", kanban.handlers!.archiveCard!, {
          ...input,
          card: cardInfo(s, input.cardId),
        })
        .then((r) => r.output);
    },
  };
}
