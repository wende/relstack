/**
 * Shared Time Machine replay core.
 *
 * Positions are envelope-prefix indexes: position 0 is before every event,
 * position N is after the first N causally ordered envelopes. Only domain
 * envelopes materialize state; boundary and journal envelopes remain visible
 * in the timeline and often produce unchanged state hashes.
 *
 * Scrubbing is naive replay-from-genesis, with one optimization hidden
 * behind `replayTo`: the timeline memoizes its last handle, so moving
 * forward (single-event stepping, a growing head) folds only the delta.
 * State hashes are computed lazily and cached per state, never eagerly per
 * position — hashing every intermediate state would make scrubbing
 * quadratic in state size.
 */
import { diffStates, stateHash, type StateDelta } from "@relstack/core/canonical";
import { compareEnvelopes, isDomainEvent, type Envelope } from "@relstack/core/envelope";
import {
  checkInvariants,
  makeRegistry,
  type PureZoneModule,
} from "@relstack/core/pure-zone";
import type { SchemaRegistry } from "@relstack/core/schema";
import { runPure } from "@relstack/core/sandbox";

export interface InvariantViolation {
  readonly id: string;
  readonly message: string;
}

export interface EventSummary {
  readonly position: number;
  readonly id: string;
  readonly schema: string;
  readonly version: number;
  readonly provenance: Envelope["provenance"];
  readonly lamport: number;
  readonly origin: string;
  readonly domain: boolean;
}

export interface StateHandle<S = unknown> {
  readonly position: number;
  readonly event: Envelope | null;
  readonly state: S;
  readonly hash: string;
  readonly previousHash: string | null;
  readonly changed: boolean;
  domainEvents(): readonly Envelope[];
  invariants(): readonly InvariantViolation[];
}

/**
 * An ephemeral what-if timeline forked at a position (spec §4). Local-only:
 * branch events are held in memory as well-formed domain envelopes (so
 * promotion stays definable, §4.3), never written back to the source
 * history, never assigned canonical positions.
 */
export interface Branch<S = unknown> {
  readonly forkPosition: number;
  /** Appended branch events, upcast to the current code's latest schemas. */
  readonly events: readonly Envelope[];
  readonly state: StateHandle<S>;
  /** Materialize a domain event with the current code. Boundary-crossing events throw. */
  append(event: Envelope): void;
  discard(): void;
}

/**
 * A branch action that would require a live boundary (or would replay a
 * recorded boundary/journal event against a diverged state). The Time
 * Machine never fabricates world responses (spec §4.1, TM-8).
 */
export class BoundaryBlockedError extends Error {
  readonly boundary: string;
  constructor(boundary: string) {
    super(
      `BoundaryBlocked: "${boundary}" requires a live boundary; branches are pure-client only and never re-execute or fabricate world responses`,
    );
    this.name = "BoundaryBlockedError";
    this.boundary = boundary;
  }
}

export interface Timeline<S = unknown> {
  readonly length: number;
  readonly domainEventCount: number;
  events(range?: { start?: number; end?: number }): Envelope[];
  summaries(range?: { start?: number; end?: number }): EventSummary[];
  replayTo(position: number): StateHandle<S>;
  scan(): IterableIterator<StateHandle<S>>;
  fork(position: number): Branch<S>;
  diff(a: StateHandle<S>, b: StateHandle<S>): readonly StateDelta[];
}

export function openTimeline<S>(
  history: readonly Envelope[],
  pureZone: PureZoneModule<S>,
): Timeline<S> {
  return new TimelineImpl(history, pureZone);
}

export function summarizeEvent(position: number, event: Envelope): EventSummary {
  return {
    position,
    id: event.id,
    schema: event.schema.name,
    version: event.schema.v,
    provenance: event.provenance,
    lamport: event.clock.lamport,
    origin: event.clock.origin,
    domain: isDomainEvent(event),
  };
}

/** An immutable state plus its lazily computed canonical hash. */
interface Cell<S> {
  readonly state: S;
  hash?: string;
}

function hashOf<S>(cell: Cell<S>): string {
  return (cell.hash ??= stateHash(cell.state));
}

class TimelineImpl<S> implements Timeline<S> {
  readonly #ordered: Envelope[];
  readonly #domainByIndex: (Envelope | null)[];
  readonly #pureZone: PureZoneModule<S>;
  readonly #registry: SchemaRegistry;
  #memo: { position: number; cell: Cell<S>; prev: Cell<S> | null } | null = null;

  constructor(history: readonly Envelope[], pureZone: PureZoneModule<S>) {
    this.#ordered = [...history].sort(compareEnvelopes);
    this.#pureZone = pureZone;
    this.#registry = makeRegistry(pureZone);
    this.#domainByIndex = runPure(() =>
      this.#ordered.map((event) => (isDomainEvent(event) ? this.#registry.upcast(event) : null)),
    );
  }

  get length(): number {
    return this.#ordered.length;
  }

  get domainEventCount(): number {
    return this.#domainByIndex.filter(Boolean).length;
  }

  events(range: { start?: number; end?: number } = {}): Envelope[] {
    const { start, end } = this.#range(range);
    return this.#ordered.slice(start, end);
  }

  summaries(range: { start?: number; end?: number } = {}): EventSummary[] {
    const { start, end } = this.#range(range);
    return this.#ordered.slice(start, end).map((event, i) => summarizeEvent(start + i + 1, event));
  }

  replayTo(position: number): StateHandle<S> {
    this.#assertPosition(position);
    let start: number;
    let cell: Cell<S>;
    let prev: Cell<S> | null;
    if (this.#memo && this.#memo.position <= position) {
      ({ cell, prev } = this.#memo);
      start = this.#memo.position;
    } else {
      cell = { state: runPure(() => this.#pureZone.materializer.init()) };
      prev = null;
      start = 0;
    }
    if (start < position) {
      const folded = runPure(() => {
        let cur = cell;
        let previous = prev;
        for (let i = start; i < position; i++) {
          previous = cur;
          const domain = this.#domainByIndex[i];
          if (domain) cur = { state: this.#pureZone.materializer.apply(cur.state, domain) };
        }
        return { cur, previous };
      });
      cell = folded.cur;
      prev = folded.previous;
    }
    this.#memo = { position, cell, prev };
    return this.#handle(position, cell, prev);
  }

  *scan(): IterableIterator<StateHandle<S>> {
    let cell: Cell<S> = { state: runPure(() => this.#pureZone.materializer.init()) };
    yield this.#handle(0, cell, null);

    for (let i = 0; i < this.#ordered.length; i++) {
      const prev = cell;
      const domain = this.#domainByIndex[i];
      if (domain) {
        cell = { state: runPure(() => this.#pureZone.materializer.apply(prev.state, domain)) };
      }
      yield this.#handle(i + 1, cell, prev);
    }
  }

  fork(position: number): Branch<S> {
    const base = this.replayTo(position);
    return new BranchImpl(
      this.#pureZone,
      this.#registry,
      position,
      { state: base.state, hash: base.hash },
      () => this.#domainEventsTo(position),
    );
  }

  diff(a: StateHandle<S>, b: StateHandle<S>): readonly StateDelta[] {
    return diffStates(a.state, b.state);
  }

  #handle(position: number, cell: Cell<S>, prev: Cell<S> | null): StateHandle<S> {
    const timeline = this;
    return {
      position,
      event: position === 0 ? null : this.#ordered[position - 1] ?? null,
      get state() {
        return cell.state;
      },
      get hash() {
        return hashOf(cell);
      },
      get previousHash() {
        return prev ? hashOf(prev) : null;
      },
      get changed() {
        if (!prev || prev === cell) return false;
        return hashOf(prev) !== hashOf(cell);
      },
      domainEvents(): readonly Envelope[] {
        return timeline.#domainEventsTo(position);
      },
      invariants(): readonly InvariantViolation[] {
        return checkInvariants(timeline.#pureZone, timeline.#domainEventsTo(position), cell.state);
      },
    };
  }

  #domainEventsTo(position: number): Envelope[] {
    this.#assertPosition(position);
    const events: Envelope[] = [];
    for (let i = 0; i < position; i++) {
      const event = this.#domainByIndex[i];
      if (event) events.push(event);
    }
    return events;
  }

  #range(range: { start?: number; end?: number }): { start: number; end: number } {
    const start = range.start ?? 0;
    const end = range.end ?? this.#ordered.length;
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end < start || end > this.#ordered.length) {
      throw new RangeError(`invalid event range: ${start}..${end}`);
    }
    return { start, end };
  }

  #assertPosition(position: number): void {
    if (!Number.isInteger(position) || position < 0 || position > this.#ordered.length) {
      throw new RangeError(`position out of range: ${position}`);
    }
  }
}

class BranchImpl<S> implements Branch<S> {
  readonly forkPosition: number;
  readonly #pureZone: PureZoneModule<S>;
  readonly #registry: SchemaRegistry;
  readonly #base: Cell<S>;
  readonly #baseDomainEvents: () => Envelope[];
  #events: Envelope[] = [];
  #cell: Cell<S>;
  #prev: Cell<S> | null = null;
  #discarded = false;

  constructor(
    pureZone: PureZoneModule<S>,
    registry: SchemaRegistry,
    forkPosition: number,
    base: Cell<S>,
    baseDomainEvents: () => Envelope[],
  ) {
    this.forkPosition = forkPosition;
    this.#pureZone = pureZone;
    this.#registry = registry;
    this.#base = base;
    this.#baseDomainEvents = baseDomainEvents;
    this.#cell = base;
  }

  get events(): readonly Envelope[] {
    return [...this.#events];
  }

  append(event: Envelope): void {
    if (this.#discarded) throw new Error("branch discarded: no further appends");
    if (event.provenance !== "client-log") throw new BoundaryBlockedError(event.provenance);
    if (!isDomainEvent(event)) throw new BoundaryBlockedError(event.schema.name);
    const upcast = runPure(() => this.#registry.upcast(event));
    const next = runPure(() => this.#pureZone.materializer.apply(this.#cell.state, upcast));
    this.#prev = this.#cell;
    this.#cell = { state: next };
    this.#events.push(upcast);
  }

  get state(): StateHandle<S> {
    if (this.#discarded) throw new Error("branch discarded: state is gone");
    const branch = this;
    const cell = this.#cell;
    const prev = this.#prev;
    const events = [...this.#events];
    return {
      position: this.forkPosition + events.length,
      event: events.at(-1) ?? null,
      get state() {
        return cell.state;
      },
      get hash() {
        return hashOf(cell);
      },
      get previousHash() {
        return prev ? hashOf(prev) : null;
      },
      get changed() {
        if (!prev || prev === cell) return false;
        return hashOf(prev) !== hashOf(cell);
      },
      domainEvents(): readonly Envelope[] {
        return [...branch.#baseDomainEvents(), ...events];
      },
      invariants(): readonly InvariantViolation[] {
        return checkInvariants(
          branch.#pureZone,
          [...branch.#baseDomainEvents(), ...events],
          cell.state,
        );
      },
    };
  }

  discard(): void {
    this.#discarded = true;
    this.#events = [];
    this.#cell = this.#base;
    this.#prev = null;
  }
}
