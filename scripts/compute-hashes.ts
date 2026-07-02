/**
 * Recomputes the expected replay hashes fixture (tests/acceptance/
 * expected-hashes.json) from the committed reference histories. Run after
 * regenerating histories.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { stateHash } from "@relstack/core/canonical";
import { parseRel } from "@relstack/core/envelope";
import { domainEvents, foldEvents, makeRegistry } from "@relstack/core/pure-zone";
import { loadPureZoneModule } from "@relstack/verify/load";

const root = join(import.meta.dirname, "..");
const out: Record<string, { events: number; stateHash: string }> = {};
for (const name of ["kanban", "chat", "physics"]) {
  const module = await loadPureZoneModule(join(root, `examples/${name}/src/pure`));
  const history = parseRel(readFileSync(join(root, `examples/${name}/history/reference.rel`), "utf8"));
  const events = domainEvents(history, makeRegistry(module));
  out[name] = {
    events: history.length,
    stateHash: stateHash(foldEvents(module.materializer, events)),
  };
}
writeFileSync(join(root, "tests/acceptance/expected-hashes.json"), JSON.stringify(out, null, 2) + "\n");
console.log(JSON.stringify(out, null, 2));
