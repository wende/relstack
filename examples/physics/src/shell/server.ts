/**
 * Static server for the canvas shell.
 *
 *   npm run serve -w @relstack-examples/physics   # http://localhost:4003
 *
 * (build:web compiles src/pure/sim.ts to web/dist/sim.js first — the exact
 * pure module the verifier replays is what runs in the browser.)
 */
import { readFileSync, existsSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, normalize } from "node:path";

const root = join(import.meta.dirname, "../../web");
const port = Number(process.env.PORT ?? 4003);
const types: Record<string, string> = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".rel": "application/x-ndjson",
};

createServer((req, res) => {
  const url = new URL(req.url ?? "/", "http://localhost");
  const rel = url.pathname === "/" ? "/index.html" : url.pathname;
  const file = normalize(join(root, rel));
  if (!file.startsWith(root) || !existsSync(file)) {
    res.writeHead(404).end("not found");
    return;
  }
  res.writeHead(200, { "content-type": types[extname(file)] ?? "application/octet-stream" });
  res.end(readFileSync(file));
}).listen(port, () => {
  console.log(`physics canvas shell on http://localhost:${port}`);
});
