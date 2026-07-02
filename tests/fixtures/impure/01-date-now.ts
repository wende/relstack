/** @relstack pure */
export function stamp(state: { at: number }): { at: number } {
  return { at: Date.now() };
}
