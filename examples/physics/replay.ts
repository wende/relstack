/**
 * Replays a physics .rel history (e.g. one exported from the browser shell)
 * and prints the final state hash — the idempotency demo: the same history
 * folds to the same hash in the browser, in Node, on any platform.
 *
 *   tsx examples/physics/replay.ts [history/reference.rel]
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseRel } from "@relstack/core/envelope";
import { domainEvents, foldEvents, makeRegistry, checkInvariants } from "@relstack/core/pure-zone";
import physics from "./src/pure/index.ts";
import { canonical, type PhysicsState } from "./src/pure/sim.ts";
import { sha256Hex } from "@relstack/core/canonical";

const path = process.argv[2] ?? join(import.meta.dirname, "history/reference.rel");
const history = parseRel(readFileSync(path, "utf8"));
const registry = makeRegistry(physics);
const events = domainEvents(history, registry);
const state = foldEvents(physics.materializer, events) as PhysicsState;
const violations = checkInvariants(physics, events, state);

console.log(`events:      ${history.length}`);
console.log(`ticks:       ${state.stats.ticks}`);
console.log(`bodies:      ${Object.keys(state.bodies).length}`);
console.log(`collisions:  ${state.stats.collisions}`);
console.log(`state hash:  ${sha256Hex(canonical(state))}`);
if (violations.length > 0) {
  console.log(`INVARIANT VIOLATIONS:`);
  for (const v of violations) console.log(`  [${v.id}] ${v.message}`);
  process.exit(1);
}
