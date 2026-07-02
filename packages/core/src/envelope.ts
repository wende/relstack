/**
 * L0 — the event envelope and causal order.
 *
 * Every event in the system — client log entries, server journal entries,
 * boundary request/response pairs — is wrapped in this envelope. The merged
 * history (a `.rel` file, JSON-lines of envelopes) is totally ordered by
 * (lamport, origin, id) with deterministic tie-breaking, so replay is
 * unambiguous even for causally concurrent events.
 */
import { createHash } from "node:crypto";

export const ENVELOPE_VERSION = "relstack-envelope/v1" as const;

export interface Clock {
  readonly lamport: number;
  readonly origin: string;
}

export interface SchemaRef {
  readonly name: string;
  readonly v: number;
}

export type Provenance =
  | "client-log"
  | "server-journal"
  | `boundary:${string}`;

export interface Envelope<P = unknown> {
  readonly env: typeof ENVELOPE_VERSION;
  readonly id: string;
  readonly clock: Clock;
  readonly schema: SchemaRef;
  readonly provenance: Provenance;
  readonly payload: P;
}

/** Meta events (journal machinery) use `$`-prefixed schema names; domain events never do. */
export function isDomainEvent(e: Envelope): boolean {
  return !e.schema.name.startsWith("$");
}

/** Total order: lamport, then origin, then id — deterministic tie-breaking. */
export function compareEnvelopes(a: Envelope, b: Envelope): number {
  if (a.clock.lamport !== b.clock.lamport) return a.clock.lamport - b.clock.lamport;
  if (a.clock.origin !== b.clock.origin) return a.clock.origin < b.clock.origin ? -1 : 1;
  if (a.id !== b.id) return a.id < b.id ? -1 : 1;
  return 0;
}

/** Merge island exports into one causally ordered stream, deduplicated by id. */
export function mergeHistories(...streams: readonly (readonly Envelope[])[]): Envelope[] {
  const byId = new Map<string, Envelope>();
  for (const stream of streams) {
    for (const e of stream) {
      if (e.env !== ENVELOPE_VERSION) {
        throw new Error(`unknown envelope version: ${String((e as { env?: unknown }).env)}`);
      }
      if (!byId.has(e.id)) byId.set(e.id, e);
    }
  }
  return [...byId.values()].sort(compareEnvelopes);
}

const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/**
 * Deterministic ULID-shaped id generator. Live systems would use time-based
 * ULIDs; recorded reference histories use a seeded generator so the committed
 * `.rel` files are bit-reproducible.
 */
export function createIdGen(seed: string): () => string {
  let n = 0;
  return () => {
    const digest = createHash("sha256").update(`${seed}:${n++}`).digest();
    let out = "";
    for (let i = 0; i < 26; i++) out += CROCKFORD[digest[i]! % 32];
    return out;
  };
}

export function serializeRel(events: readonly Envelope[]): string {
  return events.map((e) => JSON.stringify(e)).join("\n") + (events.length ? "\n" : "");
}

export function parseRel(text: string): Envelope[] {
  const events: Envelope[] = [];
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const e = JSON.parse(trimmed) as Envelope;
    if (e.env !== ENVELOPE_VERSION) throw new Error(`unknown envelope version in .rel: ${String(e.env)}`);
    events.push(e);
  }
  return events;
}
