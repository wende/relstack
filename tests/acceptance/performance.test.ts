/**
 * AC-14 — full whole-system replay-diff of every reference history (base vs
 *         refactor, plus one mutation each to exercise the localization
 *         pass) completes well inside the 60-second CI budget.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseRel } from "@relstack/core/envelope";
import { verify } from "@relstack/verify";
import { loadPureZoneModule } from "@relstack/verify/load";

const root = join(import.meta.dirname, "../..");

const RUNS: { example: string; candidates: string[] }[] = [
  { example: "kanban", candidates: ["refactor-extract-validation", "mutation-wip-limit"] },
  { example: "chat", candidates: ["refactor-merge-materializers", "mutation-first-edit-wins"] },
  { example: "physics", candidates: ["refactor-extract-vec", "mutation-rounding"] },
];

describe("performance envelope", () => {
  it("AC-14: all replay-diffs of the reference histories finish in < 60s", async () => {
    const started = performance.now();
    for (const { example, candidates } of RUNS) {
      const base = await loadPureZoneModule(join(root, `examples/${example}/src/pure`));
      const history = parseRel(readFileSync(join(root, `examples/${example}/history/reference.rel`), "utf8"));
      for (const candidate of candidates) {
        const mod = await loadPureZoneModule(join(root, `examples/${example}/variants/${candidate}`));
        await verify(history, base, mod);
      }
    }
    const elapsed = performance.now() - started;
    expect(elapsed).toBeLessThan(60_000);
  });
});
