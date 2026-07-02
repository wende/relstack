import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { canonicalJson } from "@relstack/core/canonical";
import { ENVELOPE_VERSION, parseRel, type Envelope } from "@relstack/core/envelope";
import { domainEvents, foldEvents, makeRegistry } from "@relstack/core/pure-zone";
import { verify } from "@relstack/verify";
import { loadPureZoneModule } from "@relstack/verify/load";
import type { ChatState } from "../src/pure/state.ts";

const dir = join(import.meta.dirname, "..");
const history = () => parseRel(readFileSync(join(dir, "history/reference.rel"), "utf8"));
const legacy = () => parseRel(readFileSync(join(dir, "history/legacy-v1.rel"), "utf8"));

describe("chat example", () => {
  it("AC-11: replaying the merged history reproduces the captured production state", async () => {
    const chat = await loadPureZoneModule(join(dir, "src/pure"));
    const registry = makeRegistry(chat);
    const state = foldEvents(chat.materializer, domainEvents(history(), registry));
    const production = readFileSync(join(dir, "fixtures/production-state.json"), "utf8").trim();
    expect(canonicalJson(state)).toBe(production);
  });

  it("D1: consolidation refactor of near-duplicate materializers is EQUIVALENT", async () => {
    const base = await loadPureZoneModule(join(dir, "src/pure"));
    const refactor = await loadPureZoneModule(join(dir, "variants/refactor-merge-materializers"));
    const verdict = await verify(history(), base, refactor);
    expect(verdict.verdict).toBe("EQUIVALENT");
  });

  it("D4 flavor: the edit-conflict mutation passes a conventional single-edit test…", async () => {
    const base = await loadPureZoneModule(join(dir, "src/pure"));
    const mutant = await loadPureZoneModule(join(dir, "variants/mutation-first-edit-wins"));

    // The kind of test a suite would contain: send one message, edit it once.
    const mkEvent = (name: string, v: number, payload: unknown, lamport: number): Envelope => ({
      env: ENVELOPE_VERSION,
      id: `T${lamport}`,
      clock: { lamport, origin: "client:test" },
      schema: { name, v },
      provenance: "client-log",
      payload,
    });
    const simple = [
      mkEvent("ChannelCreated", 1, { channelId: "c", name: "C" }, 1),
      mkEvent("MessageSent", 2, { messageId: "m", channelId: "c", author: "a", text: "hi", replyTo: null }, 2),
      mkEvent("MessageEdited", 1, { messageId: "m", editor: "a", text: "hi!" }, 3),
    ];
    const baseState = foldEvents(base.materializer, simple) as ChatState;
    const mutantState = foldEvents(mutant.materializer, simple) as ChatState;
    expect(canonicalJson(mutantState)).toBe(canonicalJson(baseState)); // the test suite is blind
  });

  it("…but replay of the recorded rebase interleaving catches it and localizes it", async () => {
    const base = await loadPureZoneModule(join(dir, "src/pure"));
    const mutant = await loadPureZoneModule(join(dir, "variants/mutation-first-edit-wins"));
    const verdict = await verify(history(), base, mutant);
    expect(verdict.verdict).toBe("DIVERGENT");
    const state = verdict.divergences.find((d) => d.kind === "state")!;
    expect(state.attribution).toContain("MessageEdited");
    expect(state.firstDivergence?.schema).toBe("MessageEdited");
    // The delta is confined to the conflict-episode messages.
    for (const delta of state.delta ?? []) {
      expect(["m-200", "m-400", "m-600"]).toContain(delta.path[1]);
    }
  });

  it("duplicate-reaction mutation likewise diverges only on the conflict episodes", async () => {
    const base = await loadPureZoneModule(join(dir, "src/pure"));
    const mutant = await loadPureZoneModule(join(dir, "variants/mutation-reaction-set"));
    const verdict = await verify(history(), base, mutant);
    expect(verdict.verdict).toBe("DIVERGENT");
    const state = verdict.divergences.find((d) => d.kind === "state")!;
    for (const delta of state.delta ?? []) {
      expect(delta.path.at(-1)).toBe("🔥");
      expect(delta).toMatchObject({ base: 2, candidate: 1 });
    }
  });

  it("AC-12: pre-migration v1 history replays through v2 code via the upcaster", async () => {
    const chat = await loadPureZoneModule(join(dir, "src/pure"));
    const registry = makeRegistry(chat);
    const events = domainEvents(legacy(), registry);
    for (const e of events.filter((x) => x.schema.name === "MessageSent")) {
      expect(e.schema.v).toBe(2);
      expect((e.payload as { replyTo: unknown }).replyTo).toBeNull();
    }
    const state = foldEvents(chat.materializer, events) as ChatState;
    expect(Object.keys(state.messages)).toHaveLength(120);
    expect(state.messages["legacy-0"]!.text).toBe("legacy message #0 (edited)");

    const refactor = await loadPureZoneModule(join(dir, "variants/refactor-merge-materializers"));
    const verdict = await verify(legacy(), chat, refactor);
    expect(verdict.verdict).toBe("EQUIVALENT");
  });
});
