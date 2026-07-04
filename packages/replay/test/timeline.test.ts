import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { diffStates, stateHash } from "@relstack/core/canonical";
import { isDomainEvent, parseRel, serializeRel, type Envelope } from "@relstack/core/envelope";
import { domainEvents, foldEvents, makeRegistry, type PureZoneModule } from "@relstack/core/pure-zone";
import { BoundaryBlockedError, openTimeline } from "@relstack/replay";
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

describe("Time Machine branching", () => {
  function branchEvent(n: number, overrides: Partial<Envelope> = {}): Envelope {
    return {
      env: "relstack-envelope/v1",
      id: `branch-${n}`,
      clock: { lamport: 900_000 + n, origin: "branch" },
      schema: { name: "MessageSent", v: 2 },
      provenance: "client-log",
      payload: {
        messageId: `branch-m${n}`,
        channelId: "general",
        author: "whatif",
        text: `what if #${n}`,
        replyTo: null,
      },
      ...overrides,
    } as Envelope;
  }

  it("TM-4: same fork position + same appended events → same branch hash across 10 runs", () => {
    const history = load("examples/chat/history/reference.rel");
    const hashes = new Set<string>();
    for (let run = 0; run < 10; run++) {
      const timeline = openTimeline(history, chat);
      const branch = timeline.fork(Math.floor(timeline.length / 2));
      branch.append(branchEvent(1));
      branch.append(branchEvent(2));
      hashes.add(branch.state.hash);
      branch.discard();
    }
    expect(hashes.size).toBe(1);
  });

  it("branch events are materialized with the current code (v1 append is upcast to latest)", () => {
    const timeline = openTimeline(load("examples/chat/history/reference.rel"), chat);
    const branch = timeline.fork(timeline.length);
    branch.append(
      branchEvent(1, {
        schema: { name: "MessageSent", v: 1 },
        payload: { messageId: "branch-m1", channelId: "general", author: "whatif", text: "legacy shape" },
      }),
    );
    expect(branch.events).toHaveLength(1);
    expect(branch.events[0]!.schema.v).toBe(2);
    const state = branch.state.state as { messages: Record<string, { replyTo: string | null }> };
    expect(state.messages["branch-m1"]).toMatchObject({ replyTo: null });
  });

  it("TM-8: boundary-crossing appends are rejected with a structured error, branch state untouched", () => {
    const timeline = openTimeline(load("examples/chat/history/reference.rel"), chat);
    const branch = timeline.fork(timeline.length);
    const before = branch.state.hash;

    const boundary = branchEvent(1, { provenance: "boundary:link-preview" });
    expect(() => branch.append(boundary)).toThrowError(BoundaryBlockedError);
    try {
      branch.append(boundary);
    } catch (err) {
      expect((err as BoundaryBlockedError).boundary).toBe("boundary:link-preview");
    }
    expect(() => branch.append(branchEvent(2, { provenance: "server-journal" }))).toThrowError(
      BoundaryBlockedError,
    );
    expect(() =>
      branch.append(branchEvent(3, { schema: { name: "$invocation.start", v: 1 } })),
    ).toThrowError(BoundaryBlockedError);

    expect(branch.events).toHaveLength(0);
    expect(branch.state.hash).toBe(before);
  });

  it("TM-3: fork, append and discard never touch the source history or the head state", () => {
    const history = load("examples/chat/history/reference.rel");
    const beforeRel = serializeRel(history);
    const timeline = openTimeline(history, chat);
    const headBefore = timeline.replayTo(timeline.length).hash;

    const branch = timeline.fork(Math.floor(timeline.length / 2));
    branch.append(branchEvent(1));
    branch.append(branchEvent(2));
    expect(branch.state.hash).not.toBe(headBefore);
    branch.discard();
    expect(() => branch.append(branchEvent(3))).toThrowError(/discarded/);

    expect(serializeRel(history)).toBe(beforeRel);
    expect(timeline.replayTo(timeline.length).hash).toBe(headBefore);
    expect(timeline.length).toBe(history.length);
  });
});

describe("Time Machine scrub latency (TM-6, PoC scale)", () => {
  it("chat: replay-on-release ≤ 5s per position, forward stepping ≤ 100ms amortized", () => {
    const timeline = openTimeline(load("examples/chat/history/reference.rel"), chat);
    const positions = [0.01, 0.25, 0.5, 0.75, 1].map((f) => Math.floor(timeline.length * f));

    for (const position of positions) {
      const started = performance.now();
      timeline.replayTo(position);
      expect(performance.now() - started).toBeLessThan(5_000);
    }

    // Forward stepping folds only the delta behind replayTo (spec §3.2).
    const from = Math.floor(timeline.length / 2);
    timeline.replayTo(from);
    const started = performance.now();
    const steps = 100;
    for (let i = 1; i <= steps; i++) timeline.replayTo(from + i);
    expect((performance.now() - started) / steps).toBeLessThan(100);
  });
});

function uniquePositions(positions: number[]): number[] {
  return [...new Set(positions)].sort((a, b) => a - b);
}
