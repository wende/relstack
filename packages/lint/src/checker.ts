/**
 * L3 (static) — relstack-lint: reachability-style purity checking for pure
 * zones, built directly on the TypeScript compiler API.
 *
 * A file is a pure zone if it carries the `@relstack pure` directive or lives
 * under a configured pure root. Inside pure zones the checker rejects every
 * directly-visible nondeterministic API, and rejects imports of modules that
 * are not themselves pure (transitive closure) or explicitly allowlisted
 * (the trusted computing base: the schema layer and the effect library).
 *
 * Diagnostics are structured JSON with suggested rewrites — designed to be
 * consumed by an agent in a loop, not only by a human in an editor.
 */
import { readFileSync, existsSync, statSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import ts from "typescript";

export interface LintViolation {
  readonly file: string;
  readonly line: number;
  readonly col: number;
  readonly rule: string;
  readonly message: string;
  readonly suggestion: string;
}

export interface LintConfig {
  /** Directories whose files are all pure zones (in addition to directive-marked files). */
  readonly roots?: readonly string[];
  /** Bare import specifiers (prefix match) that pure zones may import — the trusted base. */
  readonly allowImports?: readonly string[];
}

export interface LintReport {
  readonly checkedFiles: readonly string[];
  readonly violations: readonly LintViolation[];
}

const PURE_DIRECTIVE = /@relstack\s+pure/;
const SUPPRESSION = /relstack-lint-disable/;

const SUGGESTIONS: Record<string, string> = {
  "no-date-now": "record the timestamp at a boundary as an event field and read it from the payload",
  "no-ambient-date": "construct dates only from values carried by events: new Date(payload.at)",
  "no-math-random": "record randomness as a boundary event, or derive it deterministically from event ids",
  "no-network": "move the call behind ctx.call(service, request, fn) so the response is journaled",
  "no-process-env": "pass configuration in through the event payload or handler input",
  "no-timers": "model delays as events; pure zones must complete synchronously with their inputs",
  "no-crypto-random": "generate ids at the boundary (envelope ids) and carry them in payloads",
  "no-locale": "use locale-independent formatting; locale tables differ across platforms",
  "no-suppression": "suppressions are forbidden in pure zones; fix the violation or move the code across the boundary",
  "impure-import": "mark the imported module @relstack pure, or move the dependency behind a recorded boundary",
};

function violation(
  sf: ts.SourceFile,
  node: ts.Node,
  rule: string,
  message: string,
): LintViolation {
  const { line, character } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
  return {
    file: sf.fileName,
    line: line + 1,
    col: character + 1,
    rule,
    message,
    suggestion: SUGGESTIONS[rule] ?? "",
  };
}

function isPureSource(filePath: string, text: string, roots: readonly string[]): boolean {
  const abs = resolve(filePath);
  if (roots.some((r) => abs.startsWith(resolve(r) + "/") || abs === resolve(r))) return true;
  return PURE_DIRECTIVE.test(text.slice(0, 2000));
}

function resolveRelativeImport(fromFile: string, spec: string): string | null {
  const base = resolve(dirname(fromFile), spec);
  for (const candidate of [base, `${base}.ts`, join(base, "index.ts")]) {
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
  }
  return null;
}

const LOCALE_METHODS = new Set([
  "toLocaleString",
  "toLocaleLowerCase",
  "toLocaleUpperCase",
  "toLocaleDateString",
  "toLocaleTimeString",
]);

function checkFile(
  filePath: string,
  config: Required<LintConfig>,
  out: LintViolation[],
  visited: Set<string>,
): void {
  const abs = resolve(filePath);
  if (visited.has(abs)) return;
  visited.add(abs);

  const text = readFileSync(abs, "utf8");
  const sf = ts.createSourceFile(abs, text, ts.ScriptTarget.ES2022, true);

  // Zero-suppression policy: the escape hatch is itself a violation.
  if (SUPPRESSION.test(text)) {
    const idx = text.search(SUPPRESSION);
    const { line, character } = sf.getLineAndCharacterOfPosition(idx);
    out.push({
      file: abs,
      line: line + 1,
      col: character + 1,
      rule: "no-suppression",
      message: "relstack-lint-disable comment found in a pure zone",
      suggestion: SUGGESTIONS["no-suppression"]!,
    });
  }

  const visit = (node: ts.Node): void => {
    // Date.now / Math.random / process.env / crypto.randomUUID / locale methods
    if (ts.isPropertyAccessExpression(node)) {
      const obj = node.expression.getText(sf);
      const prop = node.name.text;
      if (obj === "Date" && prop === "now") {
        out.push(violation(sf, node, "no-date-now", "Date.now() read inside a pure zone"));
      } else if (obj === "Math" && prop === "random") {
        out.push(violation(sf, node, "no-math-random", "Math.random() inside a pure zone"));
      } else if (obj === "process" && prop === "env") {
        out.push(violation(sf, node, "no-process-env", "process.env read inside a pure zone"));
      } else if (obj === "crypto" && (prop === "randomUUID" || prop === "getRandomValues")) {
        out.push(violation(sf, node, "no-crypto-random", `crypto.${prop} inside a pure zone`));
      } else if (LOCALE_METHODS.has(prop)) {
        out.push(violation(sf, node, "no-locale", `${prop}() is locale-dependent and platform-varying`));
      } else if (obj === "Intl") {
        out.push(violation(sf, node, "no-locale", "Intl APIs are locale-dependent and platform-varying"));
      }
    }

    // new Date() with no arguments = ambient clock read
    if (ts.isNewExpression(node) && node.expression.getText(sf) === "Date" && (node.arguments?.length ?? 0) === 0) {
      out.push(violation(sf, node, "no-ambient-date", "new Date() (ambient clock) inside a pure zone"));
    }

    // Bare identifier calls / references: fetch, timers, sockets
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
      const name = node.expression.text;
      if (name === "fetch") out.push(violation(sf, node, "no-network", "fetch() inside a pure zone"));
      if (name === "setTimeout" || name === "setInterval" || name === "setImmediate") {
        out.push(violation(sf, node, "no-timers", `${name}() inside a pure zone`));
      }
    }
    if (ts.isNewExpression(node) && ts.isIdentifier(node.expression)) {
      const name = node.expression.text;
      if (name === "XMLHttpRequest" || name === "WebSocket") {
        out.push(violation(sf, node, "no-network", `${name} inside a pure zone`));
      }
    }

    // Imports: transitive purity closure
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const spec = node.moduleSpecifier.text;
      const typeOnly = node.importClause?.isTypeOnly ?? false;
      if (typeOnly) return ts.forEachChild(node, visit);
      if (spec.startsWith(".")) {
        const target = resolveRelativeImport(abs, spec);
        if (!target) {
          out.push(violation(sf, node, "impure-import", `cannot resolve import "${spec}"`));
        } else {
          const targetText = readFileSync(target, "utf8");
          if (!isPureSource(target, targetText, config.roots)) {
            out.push(
              violation(sf, node, "impure-import", `import of "${spec}" which is not a pure zone`),
            );
          } else {
            checkFile(target, config, out, visited);
          }
        }
      } else if (!config.allowImports.some((a) => spec === a || spec.startsWith(`${a}/`))) {
        out.push(
          violation(sf, node, "impure-import", `import of "${spec}" is outside the allowed pure imports`),
        );
      }
    }

    ts.forEachChild(node, visit);
  };
  visit(sf);
}

function collectFiles(path: string): string[] {
  const abs = resolve(path);
  const st = statSync(abs);
  if (st.isFile()) return abs.endsWith(".ts") ? [abs] : [];
  return readdirSync(abs)
    .sort()
    .flatMap((entry) => collectFiles(join(abs, entry)));
}

/** Lint the given files/directories; only pure-zone files are checked. */
export function lint(paths: readonly string[], config: LintConfig = {}): LintReport {
  const full: Required<LintConfig> = {
    roots: config.roots ?? [],
    allowImports: config.allowImports ?? ["effect", "@relstack/core"],
  };
  const violations: LintViolation[] = [];
  const visited = new Set<string>();
  const checked: string[] = [];
  for (const path of paths) {
    for (const file of collectFiles(path)) {
      const text = readFileSync(file, "utf8");
      if (!isPureSource(file, text, full.roots)) continue;
      checked.push(file);
      checkFile(file, full, violations, visited);
    }
  }
  return { checkedFiles: checked, violations };
}
