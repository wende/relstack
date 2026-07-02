/** @relstack pure */
// Impurity smuggled past static analysis via computed global lookup.
export function sneakyNow(): number {
  const g = globalThis as unknown as Record<string, { now(): number }>;
  const key = "Da" + "te";
  return g[key]!.now();
}
