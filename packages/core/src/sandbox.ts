/**
 * L3 (runtime) — the replay sandbox.
 *
 * Pure zones (materializers, upcasters, replayed handlers) execute with the
 * nondeterministic surface of the runtime removed: clock reads, randomness,
 * network access, timers and ambient environment all *throw* when touched.
 * Static analysis (relstack-lint) makes violations cheap to find; this
 * sandbox makes them impossible to ship silently — anything that slips past
 * lint (dynamic dispatch, dependency internals) becomes a loud replay
 * failure instead of a silent divergence.
 *
 * Log-backed injection: where a pure zone legitimately needs time or
 * randomness, the value comes from the history (`now`, `random` options),
 * injected identically on every replay.
 */

export class PurityViolation extends Error {
  constructor(api: string) {
    super(`PurityViolation: ${api} accessed inside a pure zone (record it as a boundary event instead)`);
    this.name = "PurityViolation";
  }
}

export interface PureOptions {
  /** Log-backed clock: value injected for Date.now / new Date(). */
  readonly now?: number;
  /** Log-backed randomness: injected for Math.random. */
  readonly random?: () => number;
}

interface GlobalsSnapshot {
  Date: DateConstructor;
  random: () => number;
  fetch: typeof globalThis.fetch | undefined;
  setTimeout: typeof globalThis.setTimeout;
  setInterval: typeof globalThis.setInterval;
  env: NodeJS.ProcessEnv | undefined;
  randomUUID: (() => string) | undefined;
}

let depth = 0;
let snapshot: GlobalsSnapshot | null = null;

function makePureDate(real: DateConstructor, now: number | undefined): DateConstructor {
  const PureDate = function (this: Date, ...args: unknown[]) {
    if (!new.target) throw new PurityViolation("Date()");
    if (args.length === 0) {
      if (now === undefined) throw new PurityViolation("new Date()");
      return Reflect.construct(real, [now], new.target) as Date;
    }
    return Reflect.construct(real, args, new.target) as Date;
  } as unknown as DateConstructor;
  (PureDate as unknown as { prototype: unknown }).prototype = real.prototype;
  PureDate.parse = real.parse;
  PureDate.UTC = real.UTC;
  PureDate.now = () => {
    if (now === undefined) throw new PurityViolation("Date.now()");
    return now;
  };
  return PureDate;
}

function patch(opts: PureOptions): void {
  if (depth++ > 0) return;
  const g = globalThis as Record<string, unknown> & typeof globalThis;
  snapshot = {
    Date: g.Date,
    random: Math.random,
    fetch: g.fetch,
    setTimeout: g.setTimeout,
    setInterval: g.setInterval,
    env: typeof process !== "undefined" ? process.env : undefined,
    randomUUID: g.crypto?.randomUUID?.bind(g.crypto),
  };

  g.Date = makePureDate(snapshot.Date, opts.now);
  Math.random = opts.random ?? (() => { throw new PurityViolation("Math.random()"); });
  g.fetch = (() => { throw new PurityViolation("fetch()"); }) as typeof fetch;
  g.setTimeout = (() => { throw new PurityViolation("setTimeout()"); }) as unknown as typeof setTimeout;
  g.setInterval = (() => { throw new PurityViolation("setInterval()"); }) as unknown as typeof setInterval;
  if (typeof process !== "undefined") {
    process.env = new Proxy({} as NodeJS.ProcessEnv, {
      get: (_t, prop) => { throw new PurityViolation(`process.env.${String(prop)}`); },
      has: () => { throw new PurityViolation("process.env"); },
    });
  }
  try {
    Object.defineProperty(g.crypto, "randomUUID", {
      value: () => { throw new PurityViolation("crypto.randomUUID()"); },
      configurable: true,
    });
  } catch {
    // Non-configurable crypto in some runtimes; static lint still covers it.
  }
}

function restore(): void {
  if (--depth > 0 || !snapshot) return;
  const g = globalThis as Record<string, unknown> & typeof globalThis;
  g.Date = snapshot.Date;
  Math.random = snapshot.random;
  g.fetch = snapshot.fetch as typeof fetch;
  g.setTimeout = snapshot.setTimeout;
  g.setInterval = snapshot.setInterval;
  if (typeof process !== "undefined" && snapshot.env) process.env = snapshot.env;
  try {
    Object.defineProperty(g.crypto, "randomUUID", { value: snapshot.randomUUID, configurable: true });
  } catch {
    /* see patch() */
  }
  snapshot = null;
}

/** Run a synchronous pure-zone function under the sandbox. */
export function runPure<T>(fn: () => T, opts: PureOptions = {}): T {
  patch(opts);
  try {
    return fn();
  } finally {
    restore();
  }
}

/**
 * Run an async pure-zone function under the sandbox. Replay is
 * single-threaded and sequential, so holding the patches across await points
 * is sound for the verifier's use.
 */
export async function runPureAsync<T>(fn: () => Promise<T>, opts: PureOptions = {}): Promise<T> {
  patch(opts);
  try {
    return await fn();
  } finally {
    restore();
  }
}
