import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { diffStates, stateHash } from "@relstack/core/canonical";
import { isDomainEvent, parseRel, serializeRel, type Envelope } from "@relstack/core/envelope";
import { domainEvents, foldEvents, makeRegistry, type PureZoneModule } from "@relstack/core/pure-zone";
import { openTimeline } from "@relstack/replay";
import chat from "../../../examples/chat/src/pure/index.ts";
import kanban from "../../../examples/kanban/src/pure/index.ts";
import physics from "../../../examples/physics/src/pure/index.ts";

const root = join(import.meta.dirname, "../../..");

const fixtures: { name: string; history: string; module: PureZoneModule }[] = [
  { name: "chat", history: "examples/chat/history/reference.rel", module: chat },
  { name: "kanban", history: "examples/kanban/history/reference.rel", module: kanban },
  { name: "physics", history: "examples/physics/history/reference.rel", module: physics },
];

function load(path: string): Envelope[] {
  return parseRel(readFileSync(join(root, path), "utf8"));
}

describe("Time Machine timeline", () => {
  for (const fixture of fixtures) {
    it(`${fixture.name}: replayTo is deterministic and matches manual prefix folds`, () => {
      const history = load(fixture.history);
      const timeline = openTimeline(history, fixture.module);
      const positions = uniquePositions([
        0,
        1,
        Math.floor(timeline.length / 2),
        timeline.length,
      ]);

      for (const position of positions) {
        const hashes = new Set<string>();
        for (let i = 0; i < 10; i++) hashes.add(timeline.replayTo(position).hash);
        expect(hashes.size).toBe(1);

        const manualEvents = domainEvents(timeline.events({ end: position }), makeRegistry(fixture.module));
        const manualState = foldEvents(fixture.module.materializer, manualEvents);
        expect(timeline.replayTo(position).hash).toBe(stateHash(manualState));
      }
    });

    it(`${fixture.name}: scan folds once across the same positions as replayTo`, () => {
      const timeline = openTimeline(load(fixture.history), fixture.module);
      const scanned = [...timeline.scan()];
      expect(scanned).toHaveLength(timeline.length + 1);
      expect(scanned[0]!.position).toBe(0);
      expect(scanned.at(-1)!.position).toBe(timeline.length);
      expect(scanned.at(-1)!.hash).toBe(timeline.replayTo(timeline.length).hash);
      expect(timeline.domainEventCount).toBe(
        domainEvents(timeline.events(), makeRegistry(fixture.module)).length,
      );
    });

    it(`${fixture.name}: diffs and invariants are exposed from state handles`, () => {
      const timeline = openTimeline(load(fixture.history), fixture.module);
      const start = timeline.replayTo(0);
      const head = timeline.replayTo(timeline.length);
      expect(timeline.diff(start, head)).toEqual(diffStates(start.state, head.state));
      expect(head.invariants()).toEqual([]);
    });

    it(`${fixture.name}: scrub and diff do not mutate the source history`, () => {
      const history = load(fixture.history);
      const beforeRel = serializeRel(history);
      const beforeJson = JSON.stringify(history);
      const timeline = openTimeline(history, fixture.module);
      const start = timeline.replayTo(0);
      const mid = timeline.replayTo(Math.floor(timeline.length / 2));
      const head = timeline.replayTo(timeline.length);
      timeline.diff(start, mid);
      timeline.diff(mid, head);
      expect(serializeRel(history)).toBe(beforeRel);
      expect(JSON.stringify(history)).toBe(beforeJson);
    });
  }

  it("keeps boundary and journal events selectable without fabricating state changes", () => {
    const timeline = openTimeline(load("examples/chat/history/reference.rel"), chat);
    const boundaryIndex = timeline.events().findIndex((event) => !isDomainEvent(event));
    expect(boundaryIndex).toBeGreaterThanOrEqual(0);

    const position = boundaryIndex + 1;
    const previous = timeline.replayTo(position - 1);
    const selected = timeline.replayTo(position);

    expect(selected.event).not.toBeNull();
    expect(selected.event!.schema.name.startsWith("$")).toBe(true);
    expect(selected.hash).toBe(previous.hash);
    expect(selected.changed).toBe(false);
  });
});

function uniquePositions(positions: number[]): number[] {
  return [...new Set(positions)].sort((a, b) => a - b);
}
