/** @relstack pure */
export function currency(amount: number): string {
  return Intl.NumberFormat("en").format(amount);
}
