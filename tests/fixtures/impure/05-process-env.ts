/** @relstack pure */
export function flagged(): boolean {
  return process.env.FEATURE_X === "1";
}
