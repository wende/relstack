/**
 * L1 (client island) — a minimal LiveStore-style client event log.
 *
 * Each client keeps an append-only log split into a synced prefix
 * (`committed`, in server order) and unsynced local events (`pending`).
 * State is a pure fold over committed + pending. Sync pushes pending events
 * to a sequencer which assigns the authoritative causal order; the client
 * then rebases: committed becomes the server order and state is re-derived.
 *
 * PoC simplification (spec §2, R3): total order is established at sync
 * points — the sequencer's arrival order is the causal order. Genuinely
 * concurrent offline edits are ordered when they reach the sequencer, and
 * every replica converges on that order.
 */
import { ENVELOPE_VERSION, type Envelope } from "./envelope.ts";
import type { SchemaRegistry } from "./schema.ts";
import type { Materializer } from "./pureZone.ts";
import { foldEvents } from "./pureZone.ts";

export class SyncServer {
  readonly log: Envelope[] = [];
  private lamport = 0;
  private readonly seen = new Set<string>();
  private readonly listeners: ((e: Envelope) => void)[] = [];

  /** The tap subscribes here — recording is passive observation (spec §4.1). */
  onCommit(listener: (e: Envelope) => void): void {
    this.listeners.push(listener);
  }

  /** Append one event, assigning the authoritative clock; returns the stamped envelope. */
  submit(e: Envelope): Envelope {
    if (this.seen.has(e.id)) {
      return this.log.find((x) => x.id === e.id)!;
    }
    this.lamport = Math.max(this.lamport, e.clock.lamport) + 1;
    const stamped: Envelope = { ...e, clock: { lamport: this.lamport, origin: e.clock.origin } };
    this.log.push(stamped);
    this.seen.add(e.id);
    for (const l of this.listeners) l(stamped);
    return stamped;
  }

  /** Append client events in arrival order, assigning authoritative clocks. */
  push(events: readonly Envelope[]): void {
    for (const e of events) this.submit(e);
  }

  since(cursor: number): Envelope[] {
    return this.log.slice(cursor);
  }
}

export class ClientStore<S = unknown> {
  committed: Envelope[] = [];
  pending: Envelope[] = [];
  private cursor = 0;
  private lamport = 0;

  constructor(
    readonly clientId: string,
    private readonly registry: SchemaRegistry,
    private readonly materializer: Materializer<S>,
    private readonly idGen: () => string,
  ) {}

  get origin(): string {
    return `client:${this.clientId}`;
  }

  /** Validate against the shared schema and append to the local log. */
  commit(name: string, payload: unknown): Envelope {
    const v = this.registry.latestVersion(name);
    const validated = this.registry.validate(name, v, payload);
    this.lamport += 1;
    const e: Envelope = {
      env: ENVELOPE_VERSION,
      id: this.idGen(),
      clock: { lamport: this.lamport, origin: this.origin },
      schema: { name, v },
      provenance: "client-log",
      payload: validated,
    };
    this.pending.push(e);
    return e;
  }

  /** state = reduce(events) — the pure fold, run in the L3 sandbox. */
  state(): S {
    return foldEvents(this.materializer, [...this.committed, ...this.pending]);
  }

  /** Push pending events, pull the authoritative suffix, rebase. */
  sync(server: SyncServer): void {
    server.push(this.pending);
    const remote = server.since(this.cursor);
    this.cursor += remote.length;
    this.committed.push(...remote);
    const acked = new Set(remote.map((e) => e.id));
    this.pending = this.pending.filter((e) => !acked.has(e.id));
    for (const e of remote) this.lamport = Math.max(this.lamport, e.clock.lamport);
  }
}
