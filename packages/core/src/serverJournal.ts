/**
 * L1 (server island) — a minimal Restate-style journaled handler runtime.
 *
 * Handlers are plain async functions receiving a `ctx`. Every side effect
 * goes through `ctx.run` (journaled step) or `ctx.call` (recorded boundary
 * request/response pair); domain events leave through `ctx.emit`. In live
 * mode the runtime executes steps and journals their results. In replay mode
 * (`replayInvocation`) step results are served from the recorded journal and
 * the live functions are never executed — the FX API is never called twice.
 */
import { ENVELOPE_VERSION, type Envelope, type Provenance, compareEnvelopes } from "./envelope.ts";
import type { SchemaRegistry } from "./schema.ts";
import { runPureAsync } from "./sandbox.ts";

export interface HandlerCtx {
  readonly input: unknown;
  /** Journaled step: executed live, served from the journal on replay. */
  run<T>(name: string, fn: () => T | Promise<T>): Promise<T>;
  /**
   * Recorded external boundary call (server↔world). The effectful adapter is
   * registered on the runtime (L2, trusted base) — pure-zone handlers only
   * name the service and the request. Request and response become boundary
   * events; on replay the response is served from the history.
   */
  call<T>(service: string, request: unknown): Promise<T>;
  /** Emit a domain event (validated against the shared schema). */
  emit(name: string, payload: unknown): void;
}

export type Handler = (ctx: HandlerCtx) => unknown | Promise<unknown>;

/** Effectful boundary adapters, keyed by service name — the shell owns these. */
export type BoundaryServices = Record<string, (request: unknown) => unknown | Promise<unknown>>;

/**
 * Where emitted domain events land. When absent they stay in the server's
 * own journal; when present (e.g. the client sync log) the sink assigns the
 * authoritative clock and the journal records an `$EventEmitted` reference —
 * this is how a server island shares the clients' causal spine.
 */
export interface EmitSink {
  submit(e: Envelope): Envelope;
}

export interface InvokeResult {
  readonly invocationId: string;
  readonly output: unknown;
  readonly emitted: readonly Envelope[];
}

export class ServerRuntime {
  readonly journal: Envelope[] = [];
  private lamport = 0;
  private readonly listeners: ((e: Envelope) => void)[] = [];

  constructor(
    private readonly opts: {
      origin: string;
      registry: SchemaRegistry;
      idGen: () => string;
      services?: BoundaryServices;
      emitTo?: EmitSink;
    },
  ) {}

  onJournal(listener: (e: Envelope) => void): void {
    this.listeners.push(listener);
  }

  private append(name: string, v: number, payload: unknown, provenance: Provenance): Envelope {
    this.lamport += 1;
    const e: Envelope = {
      env: ENVELOPE_VERSION,
      id: this.opts.idGen(),
      clock: { lamport: this.lamport, origin: this.opts.origin },
      schema: { name, v },
      provenance,
      payload,
    };
    this.journal.push(e);
    for (const l of this.listeners) l(e);
    return e;
  }

  /** Envelope an inbound message (e.g. an HTTP request) before processing — L2 inbound recording. */
  recordInbound(service: string, payload: unknown): Envelope {
    return this.append("$Inbound", 1, { service, ...asObject(payload) }, `boundary:${service}`);
  }

  async invoke(handlerName: string, handler: Handler, input: unknown): Promise<InvokeResult> {
    const invocationId = this.opts.idGen();
    this.append("$InvocationStarted", 1, { invocationId, handler: handlerName, input }, "server-journal");
    let stepIdx = 0;
    const emitted: Envelope[] = [];
    const ctx: HandlerCtx = {
      input,
      run: async (name, fn) => {
        const result = await fn();
        this.append("$Step", 1, { invocationId, step: stepIdx++, name, result }, "server-journal");
        return result;
      },
      call: async <T,>(service: string, request: unknown): Promise<T> => {
        const adapter = this.opts.services?.[service];
        if (!adapter) throw new Error(`no boundary adapter registered for service "${service}"`);
        const step = stepIdx++;
        this.append("$BoundaryRequest", 1, { invocationId, step, service, request }, `boundary:${service}`);
        const response = await adapter(request);
        this.append("$BoundaryResponse", 1, { invocationId, step, service, response }, `boundary:${service}`);
        return response as T;
      },
      emit: (name, payload) => {
        const v = this.opts.registry.latestVersion(name);
        const validated = this.opts.registry.validate(name, v, payload);
        if (this.opts.emitTo) {
          this.lamport += 1;
          const stamped = this.opts.emitTo.submit({
            env: ENVELOPE_VERSION,
            id: this.opts.idGen(),
            clock: { lamport: this.lamport, origin: this.opts.origin },
            schema: { name, v },
            provenance: "server-journal",
            payload: validated,
          });
          this.lamport = Math.max(this.lamport, stamped.clock.lamport);
          this.append("$EventEmitted", 1, { invocationId, eventId: stamped.id, name }, "server-journal");
          emitted.push(stamped);
        } else {
          emitted.push(this.append(name, v, validated, "server-journal"));
        }
      },
    };
    const output = (await handler(ctx)) ?? null;
    this.append("$InvocationCompleted", 1, { invocationId, output }, "server-journal");
    return { invocationId, output, emitted };
  }
}

function asObject(payload: unknown): Record<string, unknown> {
  return typeof payload === "object" && payload !== null ? (payload as Record<string, unknown>) : { value: payload };
}

// ---------------------------------------------------------------------------
// Replay side
// ---------------------------------------------------------------------------

export interface RecordedStep {
  readonly step: number;
  readonly kind: "run" | "call";
  readonly name: string; // step name or boundary service
  readonly request?: unknown; // for kind === "call"
  readonly result: unknown;
}

export interface RecordedInvocation {
  readonly invocationId: string;
  readonly handler: string;
  readonly input: unknown;
  readonly steps: readonly RecordedStep[];
  readonly emitted: readonly Envelope[];
  readonly output: unknown;
  /** Causal position of $InvocationStarted, for divergence localization. */
  readonly startedAt: Envelope["clock"];
}

/** Reconstruct handler invocations from a merged history — no access to the live runtime needed. */
export function extractInvocations(history: readonly Envelope[]): RecordedInvocation[] {
  const ordered = [...history].sort(compareEnvelopes);
  const byId = new Map(ordered.map((e) => [e.id, e]));
  const building = new Map<string, {
    handler: string;
    input: unknown;
    steps: RecordedStep[];
    emitted: Envelope[];
    emittedViaMeta: Envelope[];
    startedAt: Envelope["clock"];
    pendingCalls: Map<number, { name: string; request: unknown }>;
  }>();
  const done: RecordedInvocation[] = [];

  for (const e of ordered) {
    const p = e.payload as Record<string, unknown>;
    switch (e.schema.name) {
      case "$InvocationStarted":
        building.set(p.invocationId as string, {
          handler: p.handler as string,
          input: p.input,
          steps: [],
          emitted: [],
          emittedViaMeta: [],
          startedAt: e.clock,
          pendingCalls: new Map(),
        });
        break;
      case "$Step": {
        const b = building.get(p.invocationId as string);
        b?.steps.push({ step: p.step as number, kind: "run", name: p.name as string, result: p.result });
        break;
      }
      case "$BoundaryRequest": {
        const b = building.get(p.invocationId as string);
        b?.pendingCalls.set(p.step as number, { name: p.service as string, request: p.request });
        break;
      }
      case "$BoundaryResponse": {
        const b = building.get(p.invocationId as string);
        if (b) {
          const req = b.pendingCalls.get(p.step as number);
          b.steps.push({
            step: p.step as number,
            kind: "call",
            name: p.service as string,
            request: req?.request,
            result: p.response,
          });
        }
        break;
      }
      case "$EventEmitted": {
        const b = building.get(p.invocationId as string);
        const emitted = byId.get(p.eventId as string);
        if (b && emitted) b.emittedViaMeta.push(emitted);
        break;
      }
      case "$InvocationCompleted": {
        const id = p.invocationId as string;
        const b = building.get(id);
        if (b) {
          b.steps.sort((x, y) => x.step - y.step);
          const { emittedViaMeta, emitted, ...rest } = b;
          done.push({
            invocationId: id,
            output: p.output,
            // $EventEmitted references are authoritative when present (the
            // emitTo mode); the in-window scan is the fallback for runtimes
            // that journal domain events inline.
            emitted: emittedViaMeta.length > 0 ? emittedViaMeta : emitted,
            ...rest,
          });
          building.delete(id);
        }
        break;
      }
      default:
        if (e.provenance === "server-journal") {
          // A domain event emitted mid-invocation. PoC invocations are
          // sequential, so it belongs to the single invocation in flight.
          const inFlight = [...building.values()];
          if (inFlight.length === 1) inFlight[0]!.emitted.push(e);
        }
    }
  }
  return done;
}

export class ReplayJournalMismatch extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ReplayJournalMismatch";
  }
}

export interface ReplayedInvocation {
  readonly invocationId: string;
  readonly handler: string;
  readonly output: unknown;
  readonly emitted: readonly { name: string; payload: unknown }[];
  readonly boundaryRequests: readonly { service: string; request: unknown }[];
  /** Set when the code asked for steps the journal doesn't have (structural divergence). */
  readonly journalMismatch: string | null;
}

/**
 * Hermetic re-execution: run the handler code against a recorded invocation
 * with every journaled step served from the history. No live IO happens —
 * the whole thing runs inside the L3 sandbox.
 */
export async function replayInvocation(
  inv: RecordedInvocation,
  handlers: Record<string, Handler>,
  registry: SchemaRegistry,
): Promise<ReplayedInvocation> {
  const handler = handlers[inv.handler];
  if (!handler) {
    return {
      invocationId: inv.invocationId,
      handler: inv.handler,
      output: null,
      emitted: [],
      boundaryRequests: [],
      journalMismatch: `no handler named ${inv.handler} in candidate module`,
    };
  }
  let stepIdx = 0;
  let mismatch: string | null = null;
  const emitted: { name: string; payload: unknown }[] = [];
  const boundaryRequests: { service: string; request: unknown }[] = [];

  const serve = (kind: "run" | "call", name: string): RecordedStep => {
    const recorded = inv.steps[stepIdx++];
    if (!recorded) throw new ReplayJournalMismatch(`code requested ${kind} step "${name}" beyond end of journal`);
    if (recorded.kind !== kind || recorded.name !== name) {
      throw new ReplayJournalMismatch(
        `journal has ${recorded.kind}:"${recorded.name}" at step ${recorded.step}, code requested ${kind}:"${name}"`,
      );
    }
    return recorded;
  };

  const ctx: HandlerCtx = {
    input: inv.input,
    run: async (name) => serve("run", name).result as never,
    call: async <T,>(service: string, request: unknown): Promise<T> => {
      boundaryRequests.push({ service, request });
      return serve("call", service).result as T;
    },
    emit: (name, payload) => {
      const validated = registry.validate(name, registry.latestVersion(name), payload);
      emitted.push({ name, payload: validated });
    },
  };

  let output: unknown = null;
  try {
    output = (await runPureAsync(() => Promise.resolve(handler(ctx)))) ?? null;
  } catch (err) {
    if (err instanceof ReplayJournalMismatch) mismatch = err.message;
    else throw err;
  }
  return { invocationId: inv.invocationId, handler: inv.handler, output, emitted, boundaryRequests, journalMismatch: mismatch };
}
