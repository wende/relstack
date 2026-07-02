import { describe, expect, it } from "vitest";
import {
  ENVELOPE_VERSION,
  compareEnvelopes,
  createIdGen,
  mergeHistories,
  parseRel,
  serializeRel,
  type Envelope,
} from "@relstack/core/envelope";

const env = (
  id: string,
  lamport: number,
  origin: string,
  name = "Ev",
): Envelope => ({
  env: ENVELOPE_VERSION,
  id,
  clock: { lamport, origin },
  schema: { name, v: 1 },
  provenance: "client-log",
  payload: { id },
});

describe("envelope (L0)", () => {
  it("orders by lamport, then origin, then id", () => {
    const a = env("A", 2, "client:x");
    const b = env("B", 1, "client:z");
    const c = env("C", 2, "client:y");
    const d = env("D", 2, "client:x");
    const sorted = [a, c, b, d].sort(compareEnvelopes);
    expect(sorted.map((e) => e.id)).toEqual(["B", "A", "D", "C"]);
  });

  it("merges streams deduplicated by id into one causal order", () => {
    const s1 = [env("A", 1, "client:x"), env("B", 3, "client:x")];
    const s2 = [env("B", 3, "client:x"), env("C", 2, "server:main")];
    const merged = mergeHistories(s1, s2);
    expect(merged.map((e) => e.id)).toEqual(["A", "C", "B"]);
  });

  it("round-trips through .rel serialization", () => {
    const events = [env("A", 1, "client:x"), env("B", 2, "server:main")];
    expect(parseRel(serializeRel(events))).toEqual(events);
  });

  it("rejects unknown envelope versions", () => {
    const bogus = { ...env("A", 1, "client:x"), env: "relstack-envelope/v99" };
    expect(() => parseRel(JSON.stringify(bogus))).toThrow(/unknown envelope version/);
  });

  it("deterministic id generator is reproducible and ULID-shaped", () => {
    const g1 = createIdGen("seed");
    const g2 = createIdGen("seed");
    const ids = [g1(), g1(), g1()];
    expect([g2(), g2(), g2()]).toEqual(ids);
    for (const id of ids) expect(id).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
    expect(new Set(ids).size).toBe(3);
  });
});
