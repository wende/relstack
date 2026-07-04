import { Schema } from "effect";
import { describe, expect, it } from "vitest";
import { HistoryRecorder } from "@relstack/core/boundary";
import { ClientStore, SyncServer } from "@relstack/core/client-log";
import { createIdGen, type Envelope } from "@relstack/core/envelope";
import { defineEvent } from "@relstack/core/schema";
import { ServerRuntime } from "@relstack/core/server-journal";
import { makeRegistry, type PureZoneModule } from "@relstack/core/pure-zone";
import { verify } from "@relstack/verify";

// -- a toy app: deposits via client, interest applied via a server handler ---

const Deposited = defineEvent("Deposited", 1, {
  account: Schema.String,
  cents: Schema.Number,
});
const InterestApplied = defineEvent("InterestApplied", 1, {
  account: Schema.String,
  cents: Schema.Number,
});

interface S {
  balances: Record<string, number>;
}

const baseModule: PureZoneModule<S> = {
  name: "toy",
  island: "server",
  events: [Deposited, InterestApplied],
  materializer: {
    init: () => ({ balances: {} }),
    apply: (s, e) => {
      const p = e.payload as { account: string; cents: number };
      if (e.schema.name !== "Deposited" && e.schema.name !== "InterestApplied") return s;
      return { balances: { ...s.balances, [p.account]: (s.balances[p.account] ?? 0) + p.cents } };
    },
  },
  handlers: {
    applyInterest: async (ctx) => {
      const { account, balance } = ctx.input as { account: string; balance: number };
      const rate = await ctx.call<{ bps: number }>("rates", { account });
      const cents = Math.floor((balance * rate.bps) / 10_000);
      ctx.emit("InterestApplied", { account, cents });
      return { cents };
    },
  },
  invariants: [
    {
      id: "I-nonneg",
      description: "balances never negative",
      check: ({ state }) =>
        Object.entries((state as S).balances)
          .filter(([, v]) => v < 0)
          .map(([k]) => `negative balance for ${k}`),
    },
  ],
};

// behavior-preserving refactor: same arithmetic, restructured
const refactorModule: PureZoneModule<S> = {
  ...baseModule,
  materializer: {
    init: () => ({ balances: {} }),
    apply: (s, e) => {
      if (!["Deposited", "InterestApplied"].includes(e.schema.name)) return s;
      const { account, cents } = e.payload as { account: string; cents: number };
      const next = { ...s.balances };
      next[account] = (next[account] ?? 0) + cents;
      return { balances: next };
    },
  },
  handlers: {
    applyInterest: async (ctx) => {
      const input = ctx.input as { account: string; balance: number };
      const rate = await ctx.call<{ bps: number }>("rates", { account: input.account });
      const numerator = input.balance * rate.bps;
      const cents = Math.floor(numerator / 10_000);
      ctx.emit("InterestApplied", { account: input.account, cents });
      return { cents };
    },
  },
};

// seeded semantic mutation: rounding direction flipped in the handler
const mutatedHandlerModule: PureZoneModule<S> = {
  ...baseModule,
  handlers: {
    applyInterest: async (ctx) => {
      const { account, balance } = ctx.input as { account: string; balance: number };
      const rate = await ctx.call<{ bps: number }>("rates", { account });
      const cents = Math.ceil((balance * rate.bps) / 10_000); // <- mutation
      ctx.emit("InterestApplied", { account, cents });
      return { cents };
    },
  },
};

// seeded mutation in the materializer: drops interest events
const mutatedMaterializerModule: PureZoneModule<S> = {
  ...baseModule,
  materializer: {
    init: () => ({ balances: {} }),
    apply: (s, e) => {
      const p = e.payload as { account: string; cents: number };
      if (e.schema.name !== "Deposited") return s; // <- mutation: ignores InterestApplied
      return { balances: { ...s.balances, [p.account]: (s.balances[p.account] ?? 0) + p.cents } };
    },
  },
};

async function recordHistory(): Promise<Envelope[]> {
  const registry = makeRegistry(baseModule);
  const sync = new SyncServer();
  const runtime = new ServerRuntime({
    origin: "server:main",
    registry,
    idGen: createIdGen("srv"),
    services: { rates: async () => ({ bps: 250 }) },
  });
  const recorder = new HistoryRecorder().tapSyncServer(sync).tapServerRuntime(runtime);

  const client = new ClientStore<S>("anna", registry, baseModule.materializer, createIdGen("anna"));
  client.commit("Deposited", { account: "a1", cents: 10_050 });
  client.commit("Deposited", { account: "a2", cents: 999 });
  client.sync(sync);

  await runtime.invoke("applyInterest", baseModule.handlers!.applyInterest!, {
    account: "a1",
    balance: 10_050,
  });
  return recorder.merged();
}

describe("verifier (L4)", () => {
  it("returns EQUIVALENT for a behavior-preserving refactor", async () => {
    const history = await recordHistory();
    const verdict = await verify(history, baseModule, refactorModule);
    expect(verdict.verdict).toBe("EQUIVALENT");
    expect(verdict.divergences).toEqual([]);
    expect(verdict.stats.invocations).toBe(1);
  });

  it("detects a handler mutation via the boundary cross-check and state diff", async () => {
    const history = await recordHistory();
    const verdict = await verify(history, baseModule, mutatedHandlerModule);
    expect(verdict.verdict).toBe("DIVERGENT");
    const kinds = verdict.divergences.map((d) => d.kind);
    expect(kinds).toContain("event"); // emitted InterestApplied differs
    expect(kinds).toContain("output"); // handler return differs
    expect(kinds).toContain("state"); // replayed state differs
    for (const d of verdict.divergences) expect(d.classification).toBe("UNDECLARED");
  });

  it("localizes a materializer mutation to the first divergent event", async () => {
    const history = await recordHistory();
    const verdict = await verify(history, baseModule, mutatedMaterializerModule);
    expect(verdict.verdict).toBe("DIVERGENT");
    const state = verdict.divergences.find((d) => d.kind === "state");
    expect(state?.firstDivergence?.schema).toBe("InterestApplied");
    expect(state?.firstDivergence?.position).toEqual(expect.any(Number));
    expect(state?.delta).toEqual([
      { path: ["balances", "a1"], base: 10_050 + 251, candidate: 10_050 },
    ]);
  });

  it("classifies declared divergences: observed ⊆ declared passes", async () => {
    const history = await recordHistory();
    const verdict = await verify(history, baseModule, mutatedHandlerModule, {
      reason: "interest now rounds up",
      declarations: [
        { kind: "event", eventSchema: "InterestApplied" },
        { kind: "output", handler: "applyInterest" },
        { kind: "state", table: "balances" },
      ],
    });
    expect(verdict.verdict).toBe("DIVERGENT");
    expect(verdict.allDeclared).toBe(true);
  });

  it("flags undeclared divergence alongside declared ones", async () => {
    const history = await recordHistory();
    const verdict = await verify(history, baseModule, mutatedHandlerModule, {
      reason: "only the emitted event was declared",
      declarations: [{ kind: "event", eventSchema: "InterestApplied" }],
    });
    expect(verdict.allDeclared).toBe(false);
    expect(verdict.divergences.some((d) => d.classification === "UNDECLARED")).toBe(true);
    expect(verdict.divergences.some((d) => d.classification === "DECLARED")).toBe(true);
  });
});
