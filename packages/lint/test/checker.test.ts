import { readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { lint } from "@relstack/lint";

const fixtures = join(import.meta.dirname, "../../../tests/fixtures");
const impureDir = join(fixtures, "impure");

const expectedRule: Record<string, string> = {
  "01-date-now.ts": "no-date-now",
  "02-ambient-date.ts": "no-ambient-date",
  "03-math-random.ts": "no-math-random",
  "04-fetch.ts": "no-network",
  "05-process-env.ts": "no-process-env",
  "06-timers.ts": "no-timers",
  "07-crypto-uuid.ts": "no-crypto-random",
  "08-locale.ts": "no-locale",
  "09-intl.ts": "no-locale",
  "10-websocket.ts": "no-network",
  "11-suppression.ts": "no-suppression",
  "12-impure-import.ts": "impure-import",
  "13-bare-import.ts": "impure-import",
};

describe("relstack-lint (L3 static, AC-8 corpus)", () => {
  it("rejects 100% of direct impurity injections with the right rule", () => {
    const injections = readdirSync(impureDir).filter((f) => /^\d/.test(f));
    expect(injections.length).toBeGreaterThanOrEqual(13);
    for (const file of injections) {
      const report = lint([join(impureDir, file)]);
      const rules = report.violations.map((v) => v.rule);
      expect(rules, `${file} should be rejected`).not.toHaveLength(0);
      expect(rules, `${file} should trigger ${expectedRule[file]}`).toContain(expectedRule[file]);
    }
  });

  it("emits structured, agent-consumable diagnostics with suggestions", () => {
    const report = lint([join(impureDir, "01-date-now.ts")]);
    expect(report.violations[0]).toMatchObject({
      rule: "no-date-now",
      line: 3,
      suggestion: expect.stringContaining("boundary"),
    });
    expect(report.violations[0]!.file).toContain("01-date-now.ts");
  });

  it("passes a clean pure zone with transitively pure imports", () => {
    const report = lint([join(fixtures, "clean")]);
    expect(report.checkedFiles.length).toBe(2);
    expect(report.violations).toEqual([]);
  });

  it("skips files that are not pure zones", () => {
    const report = lint([join(impureDir, "impure-helper-unmarked.ts")]);
    expect(report.checkedFiles).toEqual([]);
    expect(report.violations).toEqual([]);
  });
});
