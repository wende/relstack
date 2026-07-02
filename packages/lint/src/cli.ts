/**
 * relstack-lint CLI.
 *
 *   tsx packages/lint/src/cli.ts <paths...> [--config relstack.lint.json] [--json]
 *
 * Exit code 1 if any violation is found. `--json` emits the structured
 * report (the agent-facing format); default output is human-readable.
 */
import { readFileSync } from "node:fs";
import { lint, type LintConfig } from "./checker.ts";

const args = process.argv.slice(2);
const paths: string[] = [];
let configPath: string | null = null;
let json = false;

for (let i = 0; i < args.length; i++) {
  const a = args[i]!;
  if (a === "--json") json = true;
  else if (a === "--config") configPath = args[++i] ?? null;
  else paths.push(a);
}

let config: LintConfig = {};
if (configPath) config = JSON.parse(readFileSync(configPath, "utf8")) as LintConfig;
if (paths.length === 0 && config.roots) paths.push(...config.roots);
if (paths.length === 0) {
  console.error("usage: relstack-lint <paths...> [--config file] [--json]");
  process.exit(2);
}

const report = lint(paths, config);

if (json) {
  console.log(JSON.stringify(report, null, 2));
} else {
  for (const v of report.violations) {
    console.log(`${v.file}:${v.line}:${v.col}  [${v.rule}]  ${v.message}`);
    if (v.suggestion) console.log(`    fix: ${v.suggestion}`);
  }
  console.log(
    `relstack-lint: ${report.checkedFiles.length} pure file(s) checked, ${report.violations.length} violation(s)`,
  );
}
process.exit(report.violations.length > 0 ? 1 : 0);
