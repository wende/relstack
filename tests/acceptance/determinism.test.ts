/**
 * AC-1 — replaying the reference histories against unchanged code N times
 *        yields a bit-identical state hash every time.
 * AC-2 — the hashes are pinned in expected-hashes.json; the CI matrix runs
 *        this same assertion on Linux and macOS, so any platform-dependent
 *        determinism leak fails the build.
 * AC-3 — replay is hermetic: with every network entry point patched to
 *        throw, whole-system verification still completes.
 */
import { readFileSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { stateHash } from "@relstack/core/canonical";
import { parseRel } from "@relstack/core/envelope";
import { domainEvents, foldEvents, makeRegistry } from "@relstack/core/pure-zone";
import { verify } from "@relstack/verify";
import { loadPureZoneModule } from "@relstack/verify/load";

const root = join(import.meta.dirname, "../..");
const expected = JSON.parse(
  readFileSync(join(import.meta.dirname, "expected-hashes.json"), "utf8"),
) as Record<string, { events: number; stateHash: string }>;

const EXAMPLES = ["kanban", "chat", "physics"] as const;
const REPLAYS = 10;

describe("determinism", () => {
  for (const name of EXAMPLES) {
    it(`AC-1/AC-2: ${name} replays ${REPLAYS}× to the pinned hash`, async () => {
      const module = await loadPureZoneModule(join(root, `examples/${name}/src/pure`));
      const registry = makeRegistry(module);
      const history = parseRel(readFileSync(join(root, `examples/${name}/history/reference.rel`), "utf8"));
      expect(history.length).toBe(expected[name]!.events);

      const hashes = new Set<string>();
      for (let i = 0; i < REPLAYS; i++) {
        const state = foldEvents(module.materializer, domainEvents(history, registry));
        hashes.add(stateHash(state));
      }
      expect([...hashes]).toEqual([expected[name]!.stateHash]);
    });
  }

  it("AC-3: whole-system verification completes with all network egress blocked", async () => {
    const g = globalThis as { fetch: typeof fetch };
    const originals = {
      fetch: g.fetch,
      httpRequest: http.request,
      httpsRequest: https.request,
      httpGet: http.get,
      httpsGet: https.get,
    };
    const deny = () => {
      throw new Error("network egress attempted during hermetic replay");
    };
    g.fetch = deny as typeof fetch;
    http.request = deny as typeof http.request;
    https.request = deny as typeof https.request;
    http.get = deny as typeof http.get;
    https.get = deny as typeof https.get;
    try {
      for (const name of EXAMPLES) {
        const base = await loadPureZoneModule(join(root, `examples/${name}/src/pure`));
        const history = parseRel(readFileSync(join(root, `examples/${name}/history/reference.rel`), "utf8"));
        const verdict = await verify(history, base, base);
        expect(verdict.verdict).toBe("EQUIVALENT");
      }
    } finally {
      g.fetch = originals.fetch;
      http.request = originals.httpRequest;
      https.request = originals.httpsRequest;
      http.get = originals.httpGet;
      https.get = originals.httpsGet;
    }
  });
});
