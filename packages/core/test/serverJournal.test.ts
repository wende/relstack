import { Schema } from "effect";
import { describe, expect, it } from "vitest";
import { HistoryRecorder } from "@relstack/core/boundary";
import { createIdGen } from "@relstack/core/envelope";
import { PurityViolation } from "@relstack/core/sandbox";
import { SchemaRegistry, defineEvent } from "@relstack/core/schema";
import {
  ServerRuntime,
  extractInvocations,
  replayInvocation,
  type Handler,
} from "@relstack/core/server-journal";

const Converted = defineEvent("Converted", 1, { id: Schema.String, cents: Schema.Number });
const registry = new SchemaRegistry([Converted]);

const makeRuntime = () =>
  new ServerRuntime({ origin: "server:main", registry, idGen: createIdGen("srv") });

const convert: Handler = async (ctx) => {
  const { id, amount } = ctx.input as { id: string; amount: number };
  const rate = (await ctx.call("fx", { base: "EUR" }, async () => ({ milli: 1100 }))) as {
    milli: number;
  };
  const cents = Math.floor((amount * rate.milli) / 1000);
  ctx.emit("Converted", { id, cents });
  return { cents };
};

describe("server journal (L1, mini-Restate)", () => {
  it("journals invocation, boundary pair, emitted event and completion", async () => {
    const rt = makeRuntime();
    const res = await rt.invoke("convert", convert, { id: "e1", amount: 100 });
    expect(res.output).toEqual({ cents: 110 });
    expect(res.emitted.map((e) => e.schema.name)).toEqual(["Converted"]);
    expect(rt.journal.map((e) => e.schema.name)).toEqual([
      "$InvocationStarted",
      "$BoundaryRequest",
      "$BoundaryResponse",
      "Converted",
      "$InvocationCompleted",
    ]);
    expect(rt.journal[1]!.provenance).toBe("boundary:fx");
  });

  it("replays hermetically: steps served from journal, live fn never called", async () => {
    const rt = makeRuntime();
    await rt.invoke("convert", convert, { id: "e1", amount: 100 });

    const [inv] = extractInvocations(rt.journal);
    expect(inv).toBeDefined();
    expect(inv!.steps).toEqual([
      { step: 0, kind: "call", name: "fx", request: { base: "EUR" }, result: { milli: 1100 } },
    ]);

    let liveCalls = 0;
    const hermetic: Handler = async (ctx) => {
      const { id, amount } = ctx.input as { id: string; amount: number };
      const rate = (await ctx.call("fx", { base: "EUR" }, async () => {
        liveCalls++;
        return { milli: 9999 };
      })) as { milli: number };
      ctx.emit("Converted", { id, cents: Math.floor((amount * rate.milli) / 1000) });
      return { cents: Math.floor((amount * rate.milli) / 1000) };
    };

    const replayed = await replayInvocation(inv!, { convert: hermetic }, registry);
    expect(liveCalls).toBe(0);
    expect(replayed.output).toEqual({ cents: 110 });
    expect(replayed.emitted).toEqual([{ name: "Converted", payload: { id: "e1", cents: 110 } }]);
    expect(replayed.boundaryRequests).toEqual([{ service: "fx", request: { base: "EUR" } }]);
    expect(replayed.journalMismatch).toBeNull();
  });

  it("reports a journal mismatch when candidate code changes its step structure", async () => {
    const rt = makeRuntime();
    await rt.invoke("convert", convert, { id: "e1", amount: 100 });
    const [inv] = extractInvocations(rt.journal);

    const restructured: Handler = async (ctx) => {
      await ctx.run("audit", () => "logged");
      return null;
    };
    const replayed = await replayInvocation(inv!, { convert: restructured }, registry);
    expect(replayed.journalMismatch).toMatch(/journal has call:"fx".*code requested run:"audit"/);
  });

  it("replayed handlers run inside the sandbox: impurity throws", async () => {
    const rt = makeRuntime();
    await rt.invoke("convert", convert, { id: "e1", amount: 100 });
    const [inv] = extractInvocations(rt.journal);

    const impure: Handler = async () => Date.now();
    await expect(replayInvocation(inv!, { convert: impure }, registry)).rejects.toThrow(
      PurityViolation,
    );
  });

  it("the tap observes the journal passively", async () => {
    const rt = makeRuntime();
    const recorder = new HistoryRecorder().tapServerRuntime(rt);
    await rt.invoke("convert", convert, { id: "e1", amount: 100 });
    expect(recorder.size).toBe(5);
    const merged = recorder.merged();
    expect(merged.map((e) => e.clock.lamport)).toEqual([1, 2, 3, 4, 5]);
  });
});
