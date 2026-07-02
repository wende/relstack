/**
 * L5 — export each example's event vocabulary, upcasters and invariants as
 * an agent-readable spec file (docs/spec/<example>.json). A fresh agent
 * session reads these to learn what the system *means* without archaeology
 * through the implementation.
 *
 *   npm run spec:export
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { makeRegistry } from "@relstack/core/pure-zone";
import { loadPureZoneModule } from "@relstack/verify/load";

const root = join(import.meta.dirname, "..");
const outDir = join(root, "docs/spec");
mkdirSync(outDir, { recursive: true });

for (const name of ["kanban", "chat", "physics"]) {
  const module = await loadPureZoneModule(join(root, `examples/${name}/src/pure`));
  const spec = makeRegistry(module).exportSpec(module.invariants ?? []);
  writeFileSync(join(outDir, `${name}.json`), JSON.stringify(spec, null, 2) + "\n");
  console.log(`wrote docs/spec/${name}.json`);
}
