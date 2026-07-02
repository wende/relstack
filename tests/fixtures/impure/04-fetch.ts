/** @relstack pure */
export async function rate(base: string): Promise<unknown> {
  const res = await fetch(`https://fx.example.com/${base}`);
  return res.json();
}
