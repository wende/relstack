/**
 * relstack verify CLI.
 *
 *   tsx packages/verify/src/cli.ts \
 *     --history <file.rel> --base <module> --candidate <module> \
 *     [--declarations <decl.json>] [--json]
 *
 * Exit code: 0 for EQUIVALENT (or DIVERGENT where observed ⊆ declared),
 * 1 for undeclared divergence, 2 for usage errors.
 */
import { readFileSync } from "node:fs";
import { loadHistory, loadPureZoneModule } from "./load.ts";
import { verify, type Declarations } from "./verifier.ts";

const args = process.argv.slice(2);
const opt: Record<string, string> = {};
let json = false;
for (let i = 0; i < args.length; i++) {
  const a = args[i]!;
  if (a === "--json") json = true;
  else if (a.startsWith("--")) opt[a.slice(2)] = args[++i] ?? "";
}

if (!opt.history || !opt.base || !opt.candidate) {
  console.error(
    "usage: relstack verify --history <file.rel> --base <module> --candidate <module> [--declarations <file.json>] [--json]",
  );
  process.exit(2);
}

const history = loadHistory(opt.history);
const base = await loadPureZoneModule(opt.base);
const candidate = await loadPureZoneModule(opt.candidate);
const declarations = opt.declarations
  ? (JSON.parse(readFileSync(opt.declarations, "utf8")) as Declarations)
  : undefined;

const verdict = await verify(history, base, candidate, declarations);

if (json) {
  console.log(JSON.stringify(verdict, null, 2));
} else {
  console.log(`verdict: ${verdict.verdict}`);
  console.log(
    `history: ${verdict.stats.events} events (${verdict.stats.domainEvents} domain, ${verdict.stats.invocations} invocations) replayed in ${verdict.stats.durationMs}ms`,
  );
  for (const d of verdict.divergences) {
    console.log(`\n[${d.classification}] ${d.kind} divergence on ${d.island} island`);
    console.log(`  attribution: ${d.attribution}`);
    console.log(`  ${d.detail}`);
    if (d.firstDivergence) {
      const f = d.firstDivergence;
      console.log(
        `  first divergent event: position ${f.position} / domain #${f.index} ${f.schema} (lamport ${f.lamport}, origin ${f.origin})`,
      );
    }
    for (const delta of (d.delta ?? []).slice(0, 5)) {
      console.log(
        `    ${delta.path.join(".")}: ${JSON.stringify(delta.base)} -> ${JSON.stringify(delta.candidate)}`,
      );
    }
  }
  if (verdict.verdict === "DIVERGENT") {
    console.log(
      verdict.allDeclared
        ? "\nall divergences are declared: observed ⊆ declared — change is verified as intended"
        : "\nundeclared divergence detected",
    );
  }
}

process.exit(verdict.verdict === "EQUIVALENT" || verdict.allDeclared ? 0 : 1);
