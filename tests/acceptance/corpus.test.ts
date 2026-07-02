/**
 * AC-4 — every seeded semantic mutation in the corpus is reported DIVERGENT.
 * AC-5 — zero false positives: every behavior-preserving refactor in the
 *        corpus is reported EQUIVALENT.
 * AC-6 — each detected mutation is localized to the right island and, where
 *        state diverges, to the correct first divergent event.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseRel } from "@relstack/core/envelope";
import { verify, type Verdict } from "@relstack/verify";
import { loadPureZoneModule } from "@relstack/verify/load";

const root = join(import.meta.dirname, "../..");

interface MutationCase {
  example: string;
  variant: string;
  groundTruth: {
    island: "client" | "server";
    /** substring expected in some divergence attribution */
    attribution: string;
    /** schema of the first divergent event, when state diverges */
    firstSchema?: string;
    /** true when final state must coincide (boundary-only detection) */
    stateClean?: boolean;
  };
}

const MUTATIONS: MutationCase[] = [
  { example: "kanban", variant: "mutation-wip-limit", groundTruth: { island: "server", attribution: "createCard" } },
  { example: "kanban", variant: "mutation-cover-color", groundTruth: { island: "server", attribution: "createCard", stateClean: true } },
  { example: "kanban", variant: "mutation-drop-archive", groundTruth: { island: "server", attribution: "CardArchived", firstSchema: "CardArchived" } },
  { example: "kanban", variant: "mutation-column-order", groundTruth: { island: "server", attribution: "createBoard", stateClean: true } },
  { example: "chat", variant: "mutation-first-edit-wins", groundTruth: { island: "client", attribution: "MessageEdited", firstSchema: "MessageEdited" } },
  { example: "chat", variant: "mutation-reaction-set", groundTruth: { island: "client", attribution: "ReactionAdded", firstSchema: "ReactionAdded" } },
  { example: "chat", variant: "mutation-preview-title", groundTruth: { island: "server", attribution: "linkPreview" } },
  { example: "physics", variant: "mutation-rounding", groundTruth: { island: "client", attribution: "Tick", firstSchema: "Tick" } },
  { example: "physics", variant: "mutation-gravity", groundTruth: { island: "client", attribution: "Tick", firstSchema: "Tick" } },
];

const REFACTORS: { example: string; variant: string }[] = [
  { example: "kanban", variant: "refactor-extract-validation" },
  { example: "kanban", variant: "refactor-rename" },
  { example: "chat", variant: "refactor-merge-materializers" },
  { example: "chat", variant: "refactor-early-returns" },
  { example: "physics", variant: "refactor-extract-vec" },
  { example: "physics", variant: "refactor-dead-code" },
];

async function runVerify(example: string, variant: string): Promise<Verdict> {
  const base = await loadPureZoneModule(join(root, `examples/${example}/src/pure`));
  const candidate = await loadPureZoneModule(join(root, `examples/${example}/variants/${variant}`));
  const history = parseRel(readFileSync(join(root, `examples/${example}/history/reference.rel`), "utf8"));
  return verify(history, base, candidate);
}

describe("verification power", () => {
  it(`AC-4: 100% of the ${MUTATIONS.length}-mutation corpus is detected`, async () => {
    for (const m of MUTATIONS) {
      const verdict = await runVerify(m.example, m.variant);
      expect(verdict.verdict, `${m.example}/${m.variant} must be DIVERGENT`).toBe("DIVERGENT");
    }
  });

  it(`AC-5: 0 false positives across the ${REFACTORS.length}-refactor corpus`, async () => {
    for (const r of REFACTORS) {
      const verdict = await runVerify(r.example, r.variant);
      expect(verdict.verdict, `${r.example}/${r.variant} must be EQUIVALENT`).toBe("EQUIVALENT");
      expect(verdict.divergences).toEqual([]);
    }
  });

  for (const m of MUTATIONS) {
    it(`AC-6: ${m.example}/${m.variant} localized to ${m.groundTruth.island} island (${m.groundTruth.attribution})`, async () => {
      const verdict = await runVerify(m.example, m.variant);
      const attributions = verdict.divergences.map((d) => `${d.island}:${d.attribution}`);
      expect(
        attributions.some(
          (a) => a.startsWith(`${m.groundTruth.island}:`) && a.includes(m.groundTruth.attribution),
        ),
        `expected ${m.groundTruth.island} island + "${m.groundTruth.attribution}" in ${JSON.stringify(attributions)}`,
      ).toBe(true);

      const state = verdict.divergences.find((d) => d.kind === "state");
      if (m.groundTruth.stateClean) {
        expect(state, "final state must coincide; detection is boundary-only").toBeUndefined();
      }
      if (m.groundTruth.firstSchema) {
        expect(state?.firstDivergence?.schema).toBe(m.groundTruth.firstSchema);
      }
    });
  }
});
