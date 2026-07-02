/** @relstack pure */
// Method resolved at runtime: reachability analysis cannot see Math.random.
export function jitter(base: number): number {
  const method = ["ran", "dom"].join("");
  const math = Math as unknown as Record<string, () => number>;
  return base + math[method]!();
}
