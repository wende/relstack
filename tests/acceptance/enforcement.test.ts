/**
 * AC-8 — relstack-lint rejects 100% of the direct impurity injection corpus,
 *        with the suppression escape hatch itself counted as a violation.
 * AC-9 — impurities constructed to evade static analysis (dynamic property
 *        access, dependency internals, computed dispatch) all fail loudly in
 *        the runtime sandbox — never a silent divergence.
 */
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PurityViolation, runPure } from "@relstack/core/sandbox";
import { lint } from "@relstack/lint";

const fixtures = join(import.meta.dirname, "../fixtures");

describe("enforcement", () => {
  it("AC-8: static catch rate is 100% on the injection corpus", () => {
    const impureDir = join(fixtures, "impure");
    const corpus = readdirSync(impureDir).filter((f) => /^\d/.test(f));
    expect(corpus.length).toBeGreaterThanOrEqual(13);
    const caught = corpus.filter((f) => lint([join(impureDir, f)]).violations.length > 0);
    expect(caught).toEqual(corpus);
  });

  it("AC-8: the pure example zones themselves are clean (no suppressions anywhere)", () => {
    const report = lint(
      ["kanban", "chat", "physics"].flatMap((e) => [
        join(fixtures, `../../examples/${e}/src/pure`),
        join(fixtures, `../../examples/${e}/variants`),
      ]),
    );
    expect(report.checkedFiles.length).toBeGreaterThanOrEqual(25);
    expect(report.violations).toEqual([]);
  });

  it("AC-9: adversarial impurities evade lint but the sandbox catches every one", async () => {
    const { sneakyNow } = await import("../fixtures/adversarial/dynamic-global.ts");
    const { enrich } = await import("../fixtures/adversarial/helper-chain.ts");
    const { jitter } = await import("../fixtures/adversarial/computed-dispatch.ts");
    const cases: { file: string; fn: () => unknown }[] = [
      { file: "dynamic-global.ts", fn: () => sneakyNow() },
      { file: "helper-chain.ts", fn: () => enrich({ rate: 0 }) },
      { file: "computed-dispatch.ts", fn: () => jitter(1) },
    ];
    for (const c of cases) {
      // Evades static analysis (that's the point of the corpus)…
      const report = lint([join(fixtures, "adversarial", c.file)]);
      expect(report.violations, `${c.file} must slip past lint`).toEqual([]);
      // …but converts to a loud failure inside the replay sandbox.
      expect(() => runPure(c.fn), `${c.file} must throw in the sandbox`).toThrow(PurityViolation);
    }
  });
});
