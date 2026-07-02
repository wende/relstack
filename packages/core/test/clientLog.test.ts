import { Schema } from "effect";
import { describe, expect, it } from "vitest";
import { ClientStore, SyncServer } from "@relstack/core/client-log";
import { createIdGen, type Envelope } from "@relstack/core/envelope";
import { SchemaRegistry, defineEvent } from "@relstack/core/schema";
import type { Materializer } from "@relstack/core/pure-zone";

const Appended = defineEvent("Appended", 1, { value: Schema.String });
const registry = new SchemaRegistry([Appended]);

interface S {
  values: string[];
}
const materializer: Materializer<S> = {
  init: () => ({ values: [] }),
  apply: (state, e) => ({ values: [...state.values, (e.payload as { value: string }).value] }),
};

const makeClient = (id: string) => new ClientStore<S>(id, registry, materializer, createIdGen(id));

describe("client log (L1, mini-LiveStore)", () => {
  it("folds committed + pending into state", () => {
    const c = makeClient("anna");
    c.commit("Appended", { value: "a" });
    c.commit("Appended", { value: "b" });
    expect(c.state()).toEqual({ values: ["a", "b"] });
  });

  it("validates commits against the shared schema", () => {
    const c = makeClient("anna");
    expect(() => c.commit("Appended", { nope: 1 })).toThrow();
    expect(() => c.commit("Unknown", {})).toThrow(/unknown event schema/);
  });

  it("rebases concurrent offline edits into one converged order", () => {
    const server = new SyncServer();
    const anna = makeClient("anna");
    const ben = makeClient("ben");

    // Both offline, both append concurrently.
    anna.commit("Appended", { value: "anna-1" });
    ben.commit("Appended", { value: "ben-1" });
    ben.commit("Appended", { value: "ben-2" });

    // Ben reaches the sequencer first; Anna rebases on top.
    ben.sync(server);
    anna.sync(server);
    ben.sync(server);

    const converged = ["ben-1", "ben-2", "anna-1"];
    expect(anna.state()).toEqual({ values: converged });
    expect(ben.state()).toEqual({ values: converged });
    expect(anna.pending).toEqual([]);
    // Authoritative clocks are strictly increasing (Lamport receive rule).
    const clocks = server.log.map((e) => e.clock.lamport);
    expect(clocks).toEqual([...clocks].sort((a, b) => a - b));
    expect(new Set(clocks).size).toBe(clocks.length);
  });

  it("exposes the committed stream to the tap with authoritative clocks", () => {
    const server = new SyncServer();
    const seen: Envelope[] = [];
    server.onCommit((e) => seen.push(e));
    const c = makeClient("anna");
    c.commit("Appended", { value: "a" });
    c.sync(server);
    expect(seen).toHaveLength(1);
    expect(seen[0]!.clock.origin).toBe("client:anna");
    expect(seen[0]!.provenance).toBe("client-log");
  });
});
