/**
 * Shared Time Machine replay core.
 *
 * Positions are envelope-prefix indexes: position 0 is before every event,
 * position N is after the first N causally ordered envelopes. Only domain
 * envelopes materialize state; boundary and journal envelopes remain visible
 * in the timeline and often produce unchanged state hashes.
 */
import { diffStates, stateHash, type StateDelta } from "@relstack/core/canonical";
import { compareEnvelopes, isDomainEvent, type Envelope } from "@relstack/core/envelope";
import {
  checkInvariants,
  makeRegistry,
  type PureZoneModule,
} from "@relstack/core/pure-zone";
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

export interface Timeline<S = unknown> {
  readonly length: number;
  readonly domainEventCount: number;
  events(range?: { start?: number; end?: number }): Envelope[];
  summaries(range?: { start?: number; end?: number }): EventSummary[];
  replayTo(position: number): StateHandle<S>;
  scan(): IterableIterator<StateHandle<S>>;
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

class TimelineImpl<S> implements Timeline<S> {
  readonly #ordered: Envelope[];
  readonly #domainByIndex: (Envelope | null)[];
  readonly #pureZone: PureZoneModule<S>;

  constructor(history: readonly Envelope[], pureZone: PureZoneModule<S>) {
    this.#ordered = [...history].sort(compareEnvelopes);
    this.#pureZone = pureZone;
    const registry = makeRegistry(pureZone);
    this.#domainByIndex = runPure(() =>
      this.#ordered.map((event) => (isDomainEvent(event) ? registry.upcast(event) : null)),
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
    for (const handle of this.scan()) {
      if (handle.position === position) return handle;
    }
    throw new RangeError(`position out of range: ${position}`);
  }

  *scan(): IterableIterator<StateHandle<S>> {
    let state = runPure(() => this.#pureZone.materializer.init());
    let hash = stateHash(state);
    yield this.#handle(0, state, hash, null);

    for (let i = 0; i < this.#ordered.length; i++) {
      const previousHash = hash;
      const domain = this.#domainByIndex[i];
      if (domain) {
        state = runPure(() => this.#pureZone.materializer.apply(state, domain));
      }
      hash = stateHash(state);
      yield this.#handle(i + 1, state, hash, previousHash);
    }
  }

  diff(a: StateHandle<S>, b: StateHandle<S>): readonly StateDelta[] {
    return diffStates(a.state, b.state);
  }

  #handle(position: number, state: S, hash: string, previousHash: string | null): StateHandle<S> {
    const timeline = this;
    return {
      position,
      event: position === 0 ? null : this.#ordered[position - 1] ?? null,
      state,
      hash,
      previousHash,
      changed: previousHash === null ? false : previousHash !== hash,
      domainEvents(): readonly Envelope[] {
        return timeline.#domainEventsTo(position);
      },
      invariants(): readonly InvariantViolation[] {
        return checkInvariants(timeline.#pureZone, timeline.#domainEventsTo(position), state);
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
