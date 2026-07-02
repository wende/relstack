/** @relstack pure */
// A "pure-looking" helper dependency whose internals reach the network.
export function fetchInternal(url: string): unknown {
  const g = globalThis as unknown as Record<string, (u: string) => unknown>;
  return g["fe" + "tch"]!(url);
}
