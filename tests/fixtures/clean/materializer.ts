/** @relstack pure */
import type { Envelope } from "@relstack/core/envelope";
import { totalsOf } from "./helper.ts";

interface State {
  totals: Record<string, number>;
}

export function apply(state: State, e: Envelope): State {
  const p = e.payload as { account: string; cents: number };
  if (e.schema.name !== "AmountPosted") return state;
  return { totals: { ...state.totals, [p.account]: (state.totals[p.account] ?? 0) + p.cents } };
}

export function grandTotal(state: State): number {
  // Explicit date construction from event data is fine; ambient reads are not.
  const epoch = new Date(0).getTime();
  return totalsOf(state.totals) + epoch;
}
