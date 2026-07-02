/** @relstack pure */
export function later(fn: () => void): void {
  setTimeout(fn, 100);
}
