/** @relstack pure */
export function totalsOf(totals: Record<string, number>): number {
  return Object.keys(totals)
    .sort()
    .reduce((sum, k) => sum + totals[k]!, 0);
}
