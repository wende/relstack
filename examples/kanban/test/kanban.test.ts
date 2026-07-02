import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseRel } from "@relstack/core/envelope";
import { checkInvariants, domainEvents, foldEvents, makeRegistry } from "@relstack/core/pure-zone";
import { verify } from "@relstack/verify";
import { loadPureZoneModule } from "@relstack/verify/load";
import { runScenario } from "../scenario.ts";

const dir = join(import.meta.dirname, "..");
const history = () => parseRel(readFileSync(join(dir, "history/reference.rel"), "utf8"));

describe("kanban example", () => {
  it("scenario is deterministic: regenerating produces the committed history bit-for-bit", async () => {
    const app = await runScenario();
    expect(app.recorder.toRel()).toBe(readFileSync(join(dir, "history/reference.rel"), "utf8"));
  });

  it("replayed state satisfies all invariants", async () => {
    const kanban = await loadPureZoneModule(join(dir, "src/pure"));
    const registry = makeRegistry(kanban);
    const events = domainEvents(history(), registry);
    const state = foldEvents(kanban.materializer, events);
    expect(checkInvariants(kanban, events, state)).toEqual([]);
  });

  it("D1: behavior-preserving refactor verifies EQUIVALENT", async () => {
    const base = await loadPureZoneModule(join(dir, "src/pure"));
    const refactor = await loadPureZoneModule(join(dir, "variants/refactor-extract-validation"));
    const verdict = await verify(history(), base, refactor);
    expect(verdict.verdict).toBe("EQUIVALENT");
  });

  it("D1: WIP-limit off-by-one mutation is DIVERGENT with handler attribution", async () => {
    const base = await loadPureZoneModule(join(dir, "src/pure"));
    const mutant = await loadPureZoneModule(join(dir, "variants/mutation-wip-limit"));
    const verdict = await verify(history(), base, mutant);
    expect(verdict.verdict).toBe("DIVERGENT");
    const attributions = verdict.divergences.map((d) => d.attribution).join(" ");
    expect(attributions).toContain("createCard");
    expect(attributions).toContain("moveCard");
  });

  it("AC-7: boundary-only mutation caught even though final state matches", async () => {
    const base = await loadPureZoneModule(join(dir, "src/pure"));
    const mutant = await loadPureZoneModule(join(dir, "variants/mutation-cover-color"));
    const verdict = await verify(history(), base, mutant);
    expect(verdict.verdict).toBe("DIVERGENT");
    const kinds = new Set(verdict.divergences.map((d) => d.kind));
    expect(kinds.has("event")).toBe(true);
    expect(kinds.has("state")).toBe(false); // overwritten by recolors: state coincides
  });
});
