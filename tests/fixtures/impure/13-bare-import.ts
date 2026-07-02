/** @relstack pure */
import { readFileSync } from "node:fs";
export function slurp(path: string): string {
  return readFileSync(path, "utf8");
}
