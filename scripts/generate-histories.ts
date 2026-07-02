/**
 * Regenerates every committed reference artifact from the deterministic
 * scenarios: the three .rel histories, the chat legacy v1 history, the chat
 * production-state fixture, and the expected-hashes fixture.
 *
 *   npm run histories
 */
import { execFileSync } from "node:child_process";
import { join } from "node:path";

const root = join(import.meta.dirname, "..");
const run = (script: string) => {
  console.log(`> tsx ${script}`);
  execFileSync("npx", ["tsx", script], { cwd: root, stdio: "inherit" });
};

run("examples/kanban/scenario.ts");
run("examples/chat/scenario.ts");
run("examples/chat/scenario-v1.ts");
run("examples/physics/scenario.ts");
run("scripts/compute-hashes.ts");
