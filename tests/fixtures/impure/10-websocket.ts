/** @relstack pure */
export function connect(url: string): unknown {
  return new WebSocket(url);
}
