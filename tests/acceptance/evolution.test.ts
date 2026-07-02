/**
 * AC-12 — schema migration: the pre-migration v1 history replays through the
 *         v2 code via the upcaster, and the upcaster itself passes the same
 *         purity rules as any pure zone.
 * AC-13 — expected-divergence subset check: an intentional change ships with
 *         a declaration and verifies observed ⊆ declared; a planted extra
 *         regression in the same run is flagged UNDECLARED.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseRel } from "@relstack/core/envelope";
import { domainEvents, foldEvents, makeRegistry } from "@relstack/core/pure-zone";
import { lint } from "@relstack/lint";
import { verify, type Declarations } from "@relstack/verify";
import { loadPureZoneModule } from "@relstack/verify/load";

const root = join(import.meta.dirname, "../..");

describe("evolution and declarations", () => {
  it("AC-12: v1 history replays through v2 code; the upcaster is lint-clean", async () => {
    const chat = await loadPureZoneModule(join(root, "examples/chat/src/pure"));
    const legacy = parseRel(readFileSync(join(root, "examples/chat/history/legacy-v1.rel"), "utf8"));

    // Every legacy MessageSent is upcast to v2 before the fold sees it.
    const events = domainEvents(legacy, makeRegistry(chat));
    const sent = events.filter((e) => e.schema.name === "MessageSent");
    expect(sent.length).toBeGreaterThan(100);
    for (const e of sent) expect(e.schema.v).toBe(2);
    expect(() => foldEvents(chat.materializer, events)).not.toThrow();

    // The upcaster lives in the pure zone and is subject to AC-8 rules.
    const report = lint([join(root, "examples/chat/src/pure/schemas.ts")]);
    expect(report.checkedFiles).toHaveLength(1);
    expect(report.violations).toEqual([]);

    // And migration replay composes with verification: base vs refactor over
    // the *legacy* history must still be EQUIVALENT.
    const refactor = await loadPureZoneModule(join(root, "examples/chat/variants/refactor-merge-materializers"));
    expect((await verify(legacy, chat, refactor)).verdict).toBe("EQUIVALENT");
  });

  it("AC-13: observed ⊆ declared passes; the planted regression is UNDECLARED", async () => {
    const base = await loadPureZoneModule(join(root, "examples/physics/src/pure"));
    const history = parseRel(readFileSync(join(root, "examples/physics/history/reference.rel"), "utf8"));
    const declarations = JSON.parse(
      readFileSync(join(root, "examples/physics/variants/change-sticky-walls/declaration.json"), "utf8"),
    ) as Declarations;

    const declared = await loadPureZoneModule(join(root, "examples/physics/variants/change-sticky-walls"));
    const ok = await verify(history, base, declared, declarations);
    expect(ok.verdict).toBe("DIVERGENT");
    expect(ok.allDeclared).toBe(true);
    expect(ok.divergences.every((d) => d.classification === "DECLARED")).toBe(true);

    const planted = await loadPureZoneModule(
      join(root, "examples/physics/variants/change-sticky-walls-plus-regression"),
    );
    const bad = await verify(history, base, planted, declarations);
    expect(bad.verdict).toBe("DIVERGENT");
    expect(bad.allDeclared).toBe(false);
    expect(bad.divergences.some((d) => d.classification === "UNDECLARED")).toBe(true);

    // Without any declaration, the intentional change is simply DIVERGENT.
    const undeclaredRun = await verify(history, base, declared);
    expect(undeclaredRun.allDeclared).toBe(false);
  });
});
