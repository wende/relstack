import { describe, expect, it } from "vitest";
import { FloatInStateError, canonicalJson, diffStates, stateHash } from "@relstack/core/canonical";

describe("canonical serialization", () => {
  it("sorts keys recursively so map order never reaches output", () => {
    expect(canonicalJson({ b: 1, a: { d: 2, c: 3 } })).toBe('{"a":{"c":3,"d":2},"b":1}');
    expect(stateHash({ b: 1, a: 2 })).toBe(stateHash({ a: 2, b: 1 }));
  });

  it("rejects floats in domain state (I1)", () => {
    expect(() => canonicalJson({ amount: 1.5 })).toThrow(FloatInStateError);
    expect(() => canonicalJson({ amount: 150 })).not.toThrow();
  });

  it("diffs leaf-level with full paths", () => {
    const base = { cards: { c1: { col: "todo", title: "x" } } };
    const cand = { cards: { c1: { col: "done", title: "x" } } };
    expect(diffStates(base, cand)).toEqual([
      { path: ["cards", "c1", "col"], base: "todo", candidate: "done" },
    ]);
    expect(diffStates(base, base)).toEqual([]);
  });
});
