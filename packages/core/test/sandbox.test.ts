import { describe, expect, it } from "vitest";
import { PurityViolation, runPure, runPureAsync } from "@relstack/core/sandbox";

describe("sandbox (L3 runtime)", () => {
  it("blocks clock, randomness, network, timers and env inside pure zones", () => {
    expect(() => runPure(() => Date.now())).toThrow(PurityViolation);
    expect(() => runPure(() => new Date())).toThrow(PurityViolation);
    expect(() => runPure(() => Math.random())).toThrow(PurityViolation);
    expect(() => runPure(() => fetch("https://example.com"))).toThrow(PurityViolation);
    expect(() => runPure(() => setTimeout(() => {}, 0))).toThrow(PurityViolation);
    expect(() => runPure(() => process.env.HOME)).toThrow(PurityViolation);
  });

  it("catches dynamically dispatched impurity (what static lint cannot see)", () => {
    const smuggled = () => {
      const g = globalThis as unknown as Record<string, { now(): number }>;
      const key = "Da" + "te";
      return g[key]!.now();
    };
    expect(() => runPure(smuggled)).toThrow(PurityViolation);
  });

  it("restores globals after the pure zone exits, even on throw", () => {
    expect(() => runPure(() => Date.now())).toThrow();
    expect(typeof Date.now()).toBe("number");
    expect(typeof Math.random()).toBe("number");
    expect(process.env).toBeDefined();
  });

  it("supports log-backed time and randomness injection", () => {
    const t = runPure(() => Date.now(), { now: 1234 });
    expect(t).toBe(1234);
    const d = runPure(() => new Date().getTime(), { now: 1234 });
    expect(d).toBe(1234);
    const r = runPure(() => Math.random(), { random: () => 0.5 });
    expect(r).toBe(0.5);
  });

  it("explicit date construction stays allowed (deterministic)", () => {
    expect(runPure(() => new Date(86400000).getUTCDate())).toBe(2);
  });

  it("nests without unpatching early", () => {
    runPure(() => {
      expect(() => runPure(() => Date.now())).toThrow(PurityViolation);
      expect(() => Date.now()).toThrow(PurityViolation);
    });
    expect(typeof Date.now()).toBe("number");
  });

  it("async variant holds patches across awaits", async () => {
    await expect(
      runPureAsync(async () => {
        await Promise.resolve();
        return Date.now();
      }),
    ).rejects.toThrow(PurityViolation);
    expect(typeof Date.now()).toBe("number");
  });
});
