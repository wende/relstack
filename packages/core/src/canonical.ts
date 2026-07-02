/**
 * Canonical serialization and structural diff of materialized state.
 *
 * Two rules carry the determinism guarantee:
 *  - object keys are sorted recursively, so map iteration order never reaches
 *    the serialized form;
 *  - numbers must be safe integers (the spec's I1 rule: no floats in domain
 *    state — the largest cross-platform determinism leak).
 */
import { createHash } from "node:crypto";

export class FloatInStateError extends Error {
  constructor(path: string, value: number) {
    super(
      `non-integer number ${value} at ${path}: domain state must use integer minor units (RELStack I1)`,
    );
    this.name = "FloatInStateError";
  }
}

export function canonicalJson(value: unknown, path = "$"): string {
  if (value === null) return "null";
  switch (typeof value) {
    case "number":
      if (!Number.isSafeInteger(value)) throw new FloatInStateError(path, value);
      return JSON.stringify(value);
    case "string":
    case "boolean":
      return JSON.stringify(value);
    case "undefined":
      return "null";
    case "object": {
      if (Array.isArray(value)) {
        return `[${value.map((v, i) => canonicalJson(v, `${path}[${i}]`)).join(",")}]`;
      }
      const obj = value as Record<string, unknown>;
      const keys = Object.keys(obj).sort();
      const parts = keys
        .filter((k) => obj[k] !== undefined)
        .map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k], `${path}.${k}`)}`);
      return `{${parts.join(",")}}`;
    }
    default:
      throw new Error(`unserializable value of type ${typeof value} at ${path}`);
  }
}

export function sha256Hex(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

export function stateHash(state: unknown): string {
  return sha256Hex(canonicalJson(state));
}

export interface StateDelta {
  readonly path: readonly (string | number)[];
  readonly base: unknown;
  readonly candidate: unknown;
}

/** Structural diff over canonical forms; leaf-level deltas with full paths. */
export function diffStates(base: unknown, candidate: unknown): StateDelta[] {
  const deltas: StateDelta[] = [];
  walk(base, candidate, [], deltas);
  return deltas;
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function walk(
  a: unknown,
  b: unknown,
  path: (string | number)[],
  out: StateDelta[],
): void {
  if (a === b) return;
  if (isPlainObject(a) && isPlainObject(b)) {
    const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])].sort();
    for (const k of keys) walk(a[k], b[k], [...path, k], out);
    return;
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    const len = Math.max(a.length, b.length);
    for (let i = 0; i < len; i++) walk(a[i], b[i], [...path, i], out);
    return;
  }
  if (canonicalJson(a) === canonicalJson(b)) return;
  out.push({ path, base: a, candidate: b });
}
