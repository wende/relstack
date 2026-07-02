/**
 * The pure-zone module contract: the unit of code the verifier compares.
 *
 * Each application (and each refactor/mutation variant of it) exports one
 * `PureZoneModule` — its event vocabulary, upcasters, materializer, server
 * handlers, and invariants. `relstack verify` loads two of these and replays
 * one history through both.
 */
import type { Envelope } from "./envelope.ts";
import { compareEnvelopes, isDomainEvent } from "./envelope.ts";
import type { EventDef, Invariant, Upcaster } from "./schema.ts";
import { SchemaRegistry } from "./schema.ts";
import type { Handler } from "./serverJournal.ts";
import { runPure } from "./sandbox.ts";

export interface Materializer<S = unknown> {
  init(): S;
  apply(state: S, event: Envelope): S;
}

export interface PureZoneModule<S = unknown> {
  readonly name: string;
  readonly island: "client" | "server";
  readonly events: readonly EventDef[];
  readonly upcasters?: readonly Upcaster[];
  readonly materializer: Materializer<S>;
  readonly handlers?: Record<string, Handler>;
  readonly invariants?: readonly Invariant[];
}

export function makeRegistry(m: PureZoneModule): SchemaRegistry {
  return new SchemaRegistry(m.events, m.upcasters ?? []);
}

/**
 * The fold: state = reduce(events). Runs inside the L3 sandbox — an impure
 * materializer fails loudly here rather than diverging silently.
 */
export function foldEvents<S>(
  materializer: Materializer<S>,
  events: readonly Envelope[],
): S {
  return runPure(() => events.reduce((s, e) => materializer.apply(s, e), materializer.init()));
}

/** Domain events of a history in causal order, upcast to the module's latest schema versions. */
export function domainEvents(
  history: readonly Envelope[],
  registry: SchemaRegistry,
): Envelope[] {
  return runPure(() =>
    [...history]
      .filter(isDomainEvent)
      .sort(compareEnvelopes)
      .map((e) => registry.upcast(e)),
  );
}

export function checkInvariants(
  m: PureZoneModule,
  events: readonly Envelope[],
  state: unknown,
): { id: string; message: string }[] {
  const violations: { id: string; message: string }[] = [];
  for (const inv of m.invariants ?? []) {
    for (const message of runPure(() => inv.check({ events, state }))) {
      violations.push({ id: inv.id, message });
    }
  }
  return violations;
}
