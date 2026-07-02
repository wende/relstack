import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import { canonicalJson, stateHash } from "@relstack/core/canonical";
import { parseRel } from "@relstack/core/envelope";
import { checkInvariants, domainEvents, foldEvents, makeRegistry } from "@relstack/core/pure-zone";
import { verify, type Declarations } from "@relstack/verify";
import { loadPureZoneModule } from "@relstack/verify/load";
import { canonical, type PhysicsState } from "../src/pure/sim.ts";
import { runScenario } from "../scenario.ts";

const dir = join(import.meta.dirname, "..");
const history = () => parseRel(readFileSync(join(dir, "history/reference.rel"), "utf8"));
const declarations = (): Declarations =>
  JSON.parse(readFileSync(join(dir, "variants/change-sticky-walls/declaration.json"), "utf8"));

describe("physics example", () => {
  it("scenario is deterministic and idempotent: same .rel, same hash, twice", () => {
    const a = runScenario();
    const b = runScenario();
    expect(a.recorder.toRel()).toBe(readFileSync(join(dir, "history/reference.rel"), "utf8"));
    expect(stateHash(a.sim.state())).toBe(stateHash(b.sim.state()));
  });

  it("replay satisfies the invariants (integers only, in bounds, tick accounting)", async () => {
    const physics = await loadPureZoneModule(join(dir, "src/pure"));
    const events = domainEvents(history(), makeRegistry(physics));
    const state = foldEvents(physics.materializer, events);
    expect(checkInvariants(physics, events, state)).toEqual([]);
  });

  it("browser and verifier canonical forms agree (same fold, same hash source)", async () => {
    const physics = await loadPureZoneModule(join(dir, "src/pure"));
    const state = foldEvents(physics.materializer, domainEvents(history(), makeRegistry(physics)));
    expect(canonical(state)).toBe(canonicalJson(state));
  });

  it("D1: vector-helper refactor is EQUIVALENT", async () => {
    const base = await loadPureZoneModule(join(dir, "src/pure"));
    const refactor = await loadPureZoneModule(join(dir, "variants/refactor-extract-vec"));
    expect((await verify(history(), base, refactor)).verdict).toBe("EQUIVALENT");
  });

  it("D1: rounding mutation is DIVERGENT, localized to the first affected Tick", async () => {
    const base = await loadPureZoneModule(join(dir, "src/pure"));
    const mutant = await loadPureZoneModule(join(dir, "variants/mutation-rounding"));
    const verdict = await verify(history(), base, mutant);
    expect(verdict.verdict).toBe("DIVERGENT");
    const state = verdict.divergences.find((d) => d.kind === "state")!;
    expect(state.firstDivergence?.schema).toBe("Tick");
    expect(state.attribution).toBe("Tick materializer");
  });

  it("AC-13: intentional sticky-walls change verifies observed ⊆ declared", async () => {
    const base = await loadPureZoneModule(join(dir, "src/pure"));
    const change = await loadPureZoneModule(join(dir, "variants/change-sticky-walls"));
    const verdict = await verify(history(), base, change, declarations());
    expect(verdict.verdict).toBe("DIVERGENT");
    expect(verdict.allDeclared).toBe(true);
  });

  it("AC-13: the same declaration does NOT cover the planted extra regression", async () => {
    const base = await loadPureZoneModule(join(dir, "src/pure"));
    const planted = await loadPureZoneModule(join(dir, "variants/change-sticky-walls-plus-regression"));
    const verdict = await verify(history(), base, planted, declarations());
    expect(verdict.verdict).toBe("DIVERGENT");
    expect(verdict.allDeclared).toBe(false);
    expect(verdict.divergences.some((d) => d.classification === "UNDECLARED")).toBe(true);
  });

  it("the browser bundle is the same pure module: tsc output folds identically", async () => {
    execFileSync("npx", ["tsc", "-p", join(dir, "tsconfig.web.json")], { cwd: dir, stdio: "pipe" });
    const distPath = join(dir, "web/dist/sim.js");
    expect(existsSync(distPath)).toBe(true);
    const dist = await import(pathToFileURL(distPath).href);
    const events = history()
      .filter((e) => !e.schema.name.startsWith("$"))
      .map((e) => ({ name: e.schema.name, payload: e.payload }));
    const distState = events.reduce((s, e) => dist.applyEvent(s, e), dist.initState()) as PhysicsState;

    const physics = await loadPureZoneModule(join(dir, "src/pure"));
    const nodeState = foldEvents(physics.materializer, domainEvents(history(), makeRegistry(physics)));
    expect(dist.canonical(distState)).toBe(canonicalJson(nodeState));
  });
});
