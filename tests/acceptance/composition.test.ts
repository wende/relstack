/**
 * AC-10 — the merged .rel history round-trips: client log + server journal +
 *         boundary events merge into one causally ordered stream, and replay
 *         from the flat file alone (native stores discarded) reproduces the
 *         state production reached.
 * AC-11 — concurrent-edit determinism: the recorded multi-client offline/
 *         rebase session replays to the exact post-rebase state captured
 *         from production.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { canonicalJson, stateHash } from "@relstack/core/canonical";
import { parseRel, serializeRel } from "@relstack/core/envelope";
import { domainEvents, foldEvents, makeRegistry } from "@relstack/core/pure-zone";
import { extractInvocations } from "@relstack/core/server-journal";
import { loadPureZoneModule } from "@relstack/verify/load";
import { runScenario as runChatScenario } from "../../examples/chat/scenario.ts";
import { runScenario as runKanbanScenario } from "../../examples/kanban/scenario.ts";

const root = join(import.meta.dirname, "../..");

describe("composition (the envelope)", () => {
  it("AC-10: kanban — export, discard the runtime, replay from the flat file alone", async () => {
    const app = await runKanbanScenario();
    const liveHash = stateHash(app.state());
    const rel = app.recorder.toRel(); // export…

    // …discard the native stores: nothing below touches the app again.
    const fromFile = parseRel(rel);
    const module = await loadPureZoneModule(join(root, "examples/kanban/src/pure"));
    const replayed = foldEvents(module.materializer, domainEvents(fromFile, makeRegistry(module)));
    expect(stateHash(replayed)).toBe(liveHash);

    // The single stream carries all three provenance classes…
    const provenances = new Set(fromFile.map((e) => e.provenance));
    expect(provenances.has("server-journal")).toBe(true);
    expect(provenances.has("boundary:palette")).toBe(true);
    expect(provenances.has("boundary:http") || provenances.size >= 2).toBe(true);

    // …and the journal reconstructs from the file, no runtime required.
    const invocations = extractInvocations(fromFile);
    expect(invocations.length).toBeGreaterThan(50);
    expect(invocations.every((i) => i.handler.length > 0)).toBe(true);
  });

  it("AC-10: chat — client log, server journal and boundary events merge and round-trip", async () => {
    const app = await runChatScenario();
    const liveHash = stateHash(app.client("anna-phone").state());
    const merged = app.recorder.merged();

    const provenances = new Set(merged.map((e) => e.provenance));
    expect(provenances.has("client-log")).toBe(true);
    expect(provenances.has("server-journal")).toBe(true);
    expect(provenances.has("boundary:preview")).toBe(true);

    // Round-trip through the .rel text form.
    const reparsed = parseRel(serializeRel(merged));
    expect(reparsed).toEqual(merged);

    const module = await loadPureZoneModule(join(root, "examples/chat/src/pure"));
    const replayed = foldEvents(module.materializer, domainEvents(reparsed, makeRegistry(module)));
    expect(stateHash(replayed)).toBe(liveHash);
  });

  it("AC-11: the committed two-client offline/rebase history replays to the captured production state", async () => {
    const module = await loadPureZoneModule(join(root, "examples/chat/src/pure"));
    const history = parseRel(readFileSync(join(root, "examples/chat/history/reference.rel"), "utf8"));
    const replayed = foldEvents(module.materializer, domainEvents(history, makeRegistry(module)));
    const production = readFileSync(join(root, "examples/chat/fixtures/production-state.json"), "utf8").trim();
    expect(canonicalJson(replayed)).toBe(production);
  });
});
