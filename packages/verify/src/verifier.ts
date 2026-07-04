/**
 * L4 — the verifier: verify(history, codeA, codeB) → EQUIVALENT | DIVERGENT(report).
 *
 * Replays one captured history against two versions of an application's pure
 * zones, inside the L3 sandbox, with boundary events served from the history
 * (no live IO), and structurally diffs the results:
 *
 *  1. hermetic client/state replay through each version's materializer,
 *  2. hermetic server replay of every journaled invocation with steps served
 *     from the history,
 *  3. boundary cross-check — divergence in *what would have been emitted or
 *     sent* is detected even when final state coincidentally matches,
 *  4. structural state diff with first-divergence localization,
 *  5. invariants evaluated over both replays,
 *  6. classification of every divergence against expected-divergence
 *     declarations (observed ⊆ declared ⇒ the change ships).
 */
import {
  canonicalJson,
  diffStates,
  type StateDelta,
} from "@relstack/core/canonical";
import { compareEnvelopes, isDomainEvent, type Envelope } from "@relstack/core/envelope";
import {
  domainEvents,
  makeRegistry,
  type PureZoneModule,
} from "@relstack/core/pure-zone";
import {
  extractInvocations,
  replayInvocation,
  type ReplayedInvocation,
} from "@relstack/core/server-journal";
import { openTimeline, type Timeline } from "@relstack/replay";

export interface DeclarationMatcher {
  readonly kind?: Divergence["kind"];
  readonly table?: string;
  readonly field?: string;
  readonly eventSchema?: string;
  readonly handler?: string;
}

export interface Declarations {
  readonly reason: string;
  readonly declarations: readonly DeclarationMatcher[];
}

export interface CausalPosition {
  /** Envelope-prefix position in the ordered source history. */
  readonly position: number;
  readonly lamport: number;
  readonly origin: string;
  readonly id: string;
  readonly schema: string;
  /** Domain-event index retained for compatibility with earlier reports. */
  readonly index: number;
}

export interface Divergence {
  readonly kind: "state" | "event" | "output" | "journal" | "invariant";
  readonly island: "client" | "server";
  /** Code path responsible: materializer/handler/event schema. */
  readonly attribution: string;
  readonly detail: string;
  readonly firstDivergence?: CausalPosition;
  readonly delta?: readonly StateDelta[];
  readonly classification: "DECLARED" | "UNDECLARED";
}

export interface Verdict {
  readonly verdict: "EQUIVALENT" | "DIVERGENT";
  /** True when declarations were supplied and every divergence matched one. */
  readonly allDeclared: boolean;
  readonly divergences: readonly Divergence[];
  readonly stats: {
    readonly events: number;
    readonly domainEvents: number;
    readonly invocations: number;
    readonly durationMs: number;
  };
}

interface EmittedEvent {
  readonly name: string;
  readonly payload: unknown;
}

export async function verify(
  history: readonly Envelope[],
  base: PureZoneModule,
  candidate: PureZoneModule,
  declarations?: Declarations,
): Promise<Verdict> {
  const started = performance.now();
  const raw: Omit<Divergence, "classification">[] = [];

  const ordered = [...history].sort(compareEnvelopes);
  const invocations = extractInvocations(ordered);

  // ---- server replay + boundary cross-check -------------------------------
  // recorded emitted envelope id -> replayed replacement, per version
  const replacementsA = new Map<string, EmittedEvent>();
  const replacementsB = new Map<string, EmittedEvent>();

  if (invocations.length > 0) {
    const regA = makeRegistry(base);
    const regB = makeRegistry(candidate);
    for (const inv of invocations) {
      const repA = await replayInvocation(inv, base.handlers ?? {}, regA);
      const repB = await replayInvocation(inv, candidate.handlers ?? {}, regB);
      collectReplacements(inv.emitted, repA, replacementsA);
      collectReplacements(inv.emitted, repB, replacementsB);
      raw.push(...crossCheck(inv.startedAt, repA, repB));
    }
  }

  // ---- state replay --------------------------------------------------------
  // Each version folds the history it *would have produced*: recorded events,
  // with server-emitted payloads substituted by that version's replay.
  const eventsA = effectiveEvents(ordered, base, replacementsA);
  const eventsB = effectiveEvents(ordered, candidate, replacementsB);
  const positionById = new Map(ordered.map((event, i) => [event.id, i + 1]));
  const timelineA = openTimeline(eventsA, base);
  const timelineB = openTimeline(eventsB, candidate);

  const finalA = timelineA.replayTo(timelineA.length);
  const finalB = timelineB.replayTo(timelineB.length);

  if (finalA.hash !== finalB.hash) {
    const first = firstDivergentEvent(timelineA, timelineB, positionById);
    const delta = diffStates(finalA.state, finalB.state);
    raw.push({
      kind: "state",
      island: base.island,
      attribution: first ? `${first.schema} materializer` : `${base.name} materializer`,
      detail: `materialized states differ at ${delta.length} path(s)`,
      firstDivergence: first ?? undefined,
      delta,
    });
  }

  // ---- invariants -----------------------------------------------------------
  const baseViolations = new Set(
    finalA.invariants().map((v) => `${v.id}: ${v.message}`),
  );
  for (const v of finalB.invariants()) {
    const key = `${v.id}: ${v.message}`;
    if (!baseViolations.has(key)) {
      raw.push({
        kind: "invariant",
        island: candidate.island,
        attribution: v.id,
        detail: `invariant violated on candidate replay only — ${key}`,
      });
    }
  }

  // ---- classification -------------------------------------------------------
  const divergences: Divergence[] = raw.map((d) => ({
    ...d,
    classification: matchesDeclarations(d, declarations) ? "DECLARED" : "UNDECLARED",
  }));

  return {
    verdict: divergences.length === 0 ? "EQUIVALENT" : "DIVERGENT",
    allDeclared:
      divergences.length > 0 && divergences.every((d) => d.classification === "DECLARED"),
    divergences,
    stats: {
      events: ordered.length,
      domainEvents: eventsA.length,
      invocations: invocations.length,
      durationMs: Math.round(performance.now() - started),
    },
  };
}

function collectReplacements(
  recorded: readonly Envelope[],
  replayed: ReplayedInvocation,
  out: Map<string, EmittedEvent>,
): void {
  const n = Math.min(recorded.length, replayed.emitted.length);
  for (let i = 0; i < n; i++) out.set(recorded[i]!.id, replayed.emitted[i]!);
}

/** Boundary cross-check between the two versions' hermetic server replays. */
function crossCheck(
  at: Envelope["clock"],
  a: ReplayedInvocation,
  b: ReplayedInvocation,
): Omit<Divergence, "classification">[] {
  const out: Omit<Divergence, "classification">[] = [];
  const pos = { lamport: at.lamport, origin: at.origin };

  if (a.journalMismatch !== b.journalMismatch) {
    out.push({
      kind: "journal",
      island: "server",
      attribution: `handler ${a.handler}`,
      detail:
        b.journalMismatch !== null
          ? `candidate step structure diverges from journal: ${b.journalMismatch}`
          : `base step structure diverges from journal: ${a.journalMismatch}`,
    });
  }

  const len = Math.max(a.emitted.length, b.emitted.length);
  for (let i = 0; i < len; i++) {
    const ea = a.emitted[i];
    const eb = b.emitted[i];
    if (ea && eb && ea.name === eb.name && canonicalJson(ea.payload) === canonicalJson(eb.payload)) continue;
    out.push({
      kind: "event",
      island: "server",
      attribution: `handler ${a.handler} → ${eb?.name ?? ea?.name ?? "?"}`,
      detail: `emitted event #${i} differs (${describeEmitted(ea)} vs ${describeEmitted(eb)}) at lamport ${pos.lamport}`,
      delta: ea && eb ? diffStates(ea.payload, eb.payload) : undefined,
    });
    break; // first divergent emission per invocation is what we localize
  }

  if (canonicalJson(a.output) !== canonicalJson(b.output)) {
    out.push({
      kind: "output",
      island: "server",
      attribution: `handler ${a.handler}`,
      detail: `handler outputs differ at lamport ${pos.lamport}`,
      delta: diffStates(a.output, b.output),
    });
  }

  const reqLen = Math.max(a.boundaryRequests.length, b.boundaryRequests.length);
  for (let i = 0; i < reqLen; i++) {
    const ra = a.boundaryRequests[i];
    const rb = b.boundaryRequests[i];
    if (ra && rb && ra.service === rb.service && canonicalJson(ra.request) === canonicalJson(rb.request)) continue;
    out.push({
      kind: "event",
      island: "server",
      attribution: `handler ${a.handler} → boundary:${rb?.service ?? ra?.service ?? "?"}`,
      detail: `outbound boundary request #${i} differs — what would have been sent changed`,
      delta: ra && rb ? diffStates(ra.request, rb.request) : undefined,
    });
    break;
  }
  return out;
}

function describeEmitted(e: EmittedEvent | undefined): string {
  return e ? e.name : "∅";
}

/**
 * The event stream a given version would have produced: recorded domain
 * events in causal order, with server-emitted payloads substituted from that
 * version's hermetic replay, upcast to the version's latest schemas.
 */
function effectiveEvents(
  ordered: readonly Envelope[],
  module: PureZoneModule,
  replacements: Map<string, EmittedEvent>,
): Envelope[] {
  const registry = makeRegistry(module);
  const substituted = ordered
    .filter(isDomainEvent)
    .map((e) => {
      const r = replacements.get(e.id);
      if (!r) return e;
      return {
        ...e,
        schema: { name: r.name, v: registry.latestVersion(r.name) },
        payload: r.payload,
      };
    });
  return domainEvents(substituted, registry);
}

/** Second pass, only on divergence: one incremental scan to the first event where states differ. */
function firstDivergentEvent(
  base: Timeline<unknown>,
  candidate: Timeline<unknown>,
  positionById: ReadonlyMap<string, number>,
): CausalPosition | null {
  const a = base.scan();
  const b = candidate.scan();
  while (true) {
    const nextA = a.next();
    const nextB = b.next();
    if (nextA.done || nextB.done) return null;
    if (nextA.value.position === 0) continue;
    if (nextA.value.hash !== nextB.value.hash) {
      const e = nextA.value.event!;
      return {
        position: positionById.get(e.id) ?? nextA.value.position,
        lamport: e.clock.lamport,
        origin: e.clock.origin,
        id: e.id,
        schema: e.schema.name,
        index: nextA.value.position - 1,
      };
    }
  }
}

function matchesDeclarations(
  d: Omit<Divergence, "classification">,
  decls?: Declarations,
): boolean {
  if (!decls) return false;
  const applicable = decls.declarations.filter((m) => {
    if (m.kind && m.kind !== d.kind) return false;
    if (m.handler && !d.attribution.includes(m.handler)) return false;
    if (m.eventSchema) {
      const inAttribution = d.attribution.includes(m.eventSchema);
      const inFirst = d.firstDivergence?.schema === m.eventSchema;
      if (!inAttribution && !inFirst) return false;
    }
    return true;
  });
  if (applicable.length === 0) return false;

  // For state divergences the subset check is per delta: every observed
  // delta must be covered by at least one applicable declaration
  // (observed ⊆ declared). Non-state divergences pass on any applicable match.
  if (d.kind === "state") {
    const deltas = d.delta ?? [];
    if (deltas.length === 0) return false;
    return deltas.every((delta) =>
      applicable.some((m) => {
        const tableOk = !m.table || delta.path[0] === m.table;
        const fieldOk = !m.field || delta.path[delta.path.length - 1] === m.field;
        return tableOk && fieldOk;
      }),
    );
  }
  return true;
}
