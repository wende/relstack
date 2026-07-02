/** @relstack pure */
export function newId(): string {
  return crypto.randomUUID();
}
