/** @relstack pure */
// The impurity lives two hops away, inside an innocently imported helper.
import { fetchInternal } from "./sneaky-dep.ts";
export function enrich(state: { rate: unknown }): { rate: unknown } {
  return { rate: fetchInternal("https://fx.example.com/latest") };
}
