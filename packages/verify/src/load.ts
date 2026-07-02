/**
 * Loading of pure-zone modules and histories for the verifier.
 *
 * A "version of the code" is a path to a module (or a directory containing
 * `index.ts`) whose default export satisfies `PureZoneModule`. A git ref can
 * be verified by checking it out to a temp dir and pointing --base at it.
 */
import { readFileSync, statSync } from "node:fs";
import { resolve, join } from "node:path";
import { pathToFileURL } from "node:url";
import { parseRel, type Envelope } from "@relstack/core/envelope";
import type { PureZoneModule } from "@relstack/core/pure-zone";

export async function loadPureZoneModule(path: string): Promise<PureZoneModule> {
  let file = resolve(path);
  if (statSync(file).isDirectory()) file = join(file, "index.ts");
  const mod = (await import(pathToFileURL(file).href)) as { default?: PureZoneModule };
  const zone = mod.default;
  if (!zone || typeof zone.materializer?.apply !== "function" || !Array.isArray(zone.events)) {
    throw new Error(`${file} does not default-export a PureZoneModule`);
  }
  return zone;
}

export function loadHistory(path: string): Envelope[] {
  return parseRel(readFileSync(resolve(path), "utf8"));
}
