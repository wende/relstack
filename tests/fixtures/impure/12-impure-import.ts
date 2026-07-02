/** @relstack pure */
import { helperNow } from "./impure-helper-unmarked.ts";
export function stamp(): number {
  return helperNow();
}
