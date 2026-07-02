/**
 * L5 — events as specification.
 *
 * Event schemas are defined once (on Effect Schema), shared by every island,
 * versioned, and upcastable. Sequence invariants are declared alongside the
 * schemas and checked during replay. `exportSpec` renders the whole thing as
 * an agent-readable spec file.
 */
import { Schema } from "effect";
import type { Envelope, SchemaRef } from "./envelope.ts";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnyStruct = Schema.Schema<any, any, never>;

export interface EventDef {
  readonly name: string;
  readonly v: number;
  readonly schema: AnyStruct;
  readonly description: string;
}

export function defineEvent(
  name: string,
  v: number,
  fields: Schema.Struct.Fields,
  description = "",
): EventDef {
  return { name, v, schema: Schema.Struct(fields) as unknown as AnyStruct, description };
}

/** A pure payload migration from version `fromV` to `fromV + 1` of `event`. */
export interface Upcaster {
  readonly event: string;
  readonly fromV: number;
  readonly description: string;
  up(payload: unknown): unknown;
}

export interface InvariantContext {
  /** Domain events in causal order (meta `$…` events excluded). */
  readonly events: readonly Envelope[];
  /** Final materialized state. */
  readonly state: unknown;
}

export interface Invariant {
  readonly id: string;
  readonly description: string;
  /** Returns violation messages; empty array means the invariant holds. */
  check(ctx: InvariantContext): string[];
}

export class SchemaValidationError extends Error {
  constructor(ref: SchemaRef, cause: unknown) {
    super(`payload failed schema ${ref.name}/v${ref.v}: ${String(cause)}`);
    this.name = "SchemaValidationError";
  }
}

export class SchemaRegistry {
  private readonly byName = new Map<string, Map<number, EventDef>>();
  private readonly upcastersByName = new Map<string, Map<number, Upcaster>>();

  constructor(defs: readonly EventDef[], upcasters: readonly Upcaster[] = []) {
    for (const def of defs) {
      const versions = this.byName.get(def.name) ?? new Map<number, EventDef>();
      versions.set(def.v, def);
      this.byName.set(def.name, versions);
    }
    for (const up of upcasters) {
      const chain = this.upcastersByName.get(up.event) ?? new Map<number, Upcaster>();
      chain.set(up.fromV, up);
      this.upcastersByName.set(up.event, chain);
    }
  }

  get eventNames(): string[] {
    return [...this.byName.keys()].sort();
  }

  latestVersion(name: string): number {
    const versions = this.byName.get(name);
    if (!versions) throw new Error(`unknown event schema: ${name}`);
    return Math.max(...versions.keys());
  }

  validate(name: string, v: number, payload: unknown): unknown {
    const def = this.byName.get(name)?.get(v);
    if (!def) throw new Error(`unknown event schema: ${name}/v${v}`);
    try {
      return Schema.decodeUnknownSync(def.schema)(payload);
    } catch (cause) {
      throw new SchemaValidationError({ name, v }, cause);
    }
  }

  /**
   * Bring an envelope to the latest schema version by running the upcaster
   * chain, validating the result. Upcasters are pure-zone code: they run
   * inside the replay sandbox and are subject to relstack-lint.
   */
  upcast<P>(e: Envelope<P>): Envelope {
    const latest = this.latestVersion(e.schema.name);
    let v = e.schema.v;
    let payload: unknown = e.payload;
    while (v < latest) {
      const up = this.upcastersByName.get(e.schema.name)?.get(v);
      if (!up) throw new Error(`missing upcaster for ${e.schema.name} v${v} -> v${v + 1}`);
      payload = up.up(payload);
      v += 1;
    }
    payload = this.validate(e.schema.name, v, payload);
    if (v === e.schema.v) return e;
    return { ...e, schema: { name: e.schema.name, v }, payload };
  }

  /** Agent-readable specification of the event vocabulary. */
  exportSpec(invariants: readonly Invariant[] = []): object {
    const events = [...this.byName.entries()]
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([name, versions]) => ({
        name,
        versions: [...versions.keys()].sort((a, b) => a - b),
        latest: this.latestVersion(name),
        description: versions.get(this.latestVersion(name))?.description ?? "",
        fields: fieldNames(versions.get(this.latestVersion(name))!),
      }));
    return {
      spec: "relstack-spec/v1",
      events,
      upcasters: [...this.upcastersByName.entries()].flatMap(([event, chain]) =>
        [...chain.values()].map((u) => ({ event, fromV: u.fromV, toV: u.fromV + 1, description: u.description })),
      ),
      invariants: invariants.map((i) => ({ id: i.id, description: i.description })),
    };
  }
}

function fieldNames(def: EventDef): string[] {
  const ast = def.schema.ast;
  if (ast._tag === "TypeLiteral") {
    return ast.propertySignatures.map((p) => String(p.name)).sort();
  }
  return [];
}
