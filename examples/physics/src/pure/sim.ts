/** @relstack pure */
/**
 * The physics core: a pure fold over events, in fixed-point integer math.
 *
 * Everything is milli-units (positions in milli-pixels, velocities in
 * milli-pixels/second, restitution in milli-ratio), so domain state contains
 * no floats (RELStack I1) and replay is bit-identical across platforms and
 * across JS engines — the same file runs under Node for verification and in
 * the browser for rendering, and both fold to the same hash.
 *
 * This file is deliberately dependency-free: `tsc` output is loadable
 * directly as a browser module.
 */

export interface BodyRow {
  x: number; // milli-px
  y: number;
  vx: number; // milli-px / s
  vy: number;
  r: number; // milli-px
  restMilli: number; // wall restitution, 0..1000
}

export interface PhysicsState {
  world: { width: number; height: number; gravityMilli: number } | null;
  bodies: Record<string, BodyRow>;
  stats: { ticks: number; collisions: number; spawned: number };
}

export interface PlainEvent {
  name: string;
  payload: unknown;
}

export function initState(): PhysicsState {
  return { world: null, bodies: {}, stats: { ticks: 0, collisions: 0, spawned: 0 } };
}

/** Integer division with truncation toward zero — symmetric for ± values. */
export function scaleTrunc(value: number, num: number, den: number): number {
  const product = value * num;
  const sign = product < 0 ? -1 : 1;
  return sign * Math.floor(Math.abs(product) / den);
}

/** Integer square root (Newton's method) — no Math.sqrt float in the fold. */
export function isqrt(n: number): number {
  if (n < 2) return n;
  let x = n;
  let y = Math.floor((x + 1) / 2);
  while (y < x) {
    x = y;
    y = Math.floor((x + Math.floor(n / x)) / 2);
  }
  return x;
}

function stepBody(b: BodyRow, dtMilli: number, world: NonNullable<PhysicsState["world"]>): { body: BodyRow; bounces: number } {
  let { x, y, vx, vy } = b;
  const { width, height, gravityMilli } = world;
  let bounces = 0;

  vy += scaleTrunc(gravityMilli, dtMilli, 1000);
  x += scaleTrunc(vx, dtMilli, 1000);
  y += scaleTrunc(vy, dtMilli, 1000);

  const damp = (v: number) => -scaleTrunc(v, b.restMilli, 1000);

  if (x < b.r) {
    x = b.r + (b.r - x);
    vx = damp(vx);
    bounces++;
  } else if (x > width - b.r) {
    x = width - b.r - (x - (width - b.r));
    vx = damp(vx);
    bounces++;
  }
  if (y < b.r) {
    y = b.r + (b.r - y);
    vy = damp(vy);
    bounces++;
  } else if (y > height - b.r) {
    y = height - b.r - (y - (height - b.r));
    vy = damp(vy);
    bounces++;
  }
  // Extreme velocities could overshoot the reflection; clamp inside.
  x = Math.min(Math.max(x, b.r), width - b.r);
  y = Math.min(Math.max(y, b.r), height - b.r);

  return { body: { ...b, x, y, vx, vy }, bounces };
}

export function collidePair(a: BodyRow, b: BodyRow): { a: BodyRow; b: BodyRow; hit: boolean } {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const d2 = dx * dx + dy * dy;
  const rs = a.r + b.r;
  if (d2 === 0 || d2 >= rs * rs) return { a, b, hit: false };

  const dist = isqrt(d2);
  if (dist === 0) return { a, b, hit: false };
  const nx = scaleTrunc(dx, 1000, dist); // milli unit normal
  const ny = scaleTrunc(dy, 1000, dist);

  // Relative velocity along the normal (b relative to a), milli-px/s.
  const rel = scaleTrunc((b.vx - a.vx) * nx + (b.vy - a.vy) * ny, 1, 1000);
  if (rel >= 0) return { a, b, hit: false }; // already separating

  // Equal masses: exchange the normal velocity components.
  const jx = scaleTrunc(rel, nx, 1000);
  const jy = scaleTrunc(rel, ny, 1000);

  // Positional separation: half the overlap each, along the normal.
  const overlap = rs - dist;
  const sx = scaleTrunc(overlap, nx, 2000);
  const sy = scaleTrunc(overlap, ny, 2000);

  return {
    a: { ...a, vx: a.vx + jx, vy: a.vy + jy, x: a.x - sx, y: a.y - sy },
    b: { ...b, vx: b.vx - jx, vy: b.vy - jy, x: b.x + sx, y: b.y + sy },
    hit: true,
  };
}

export function step(state: PhysicsState, dtMilli: number): PhysicsState {
  if (!state.world) return state;
  const world = state.world;
  // Deterministic iteration order: sorted body ids, always.
  const ids = Object.keys(state.bodies).sort();
  const bodies: Record<string, BodyRow> = {};
  for (const id of ids) {
    bodies[id] = stepBody(state.bodies[id]!, dtMilli, world).body;
  }
  let collisions = 0;
  for (let i = 0; i < ids.length; i++) {
    for (let j = i + 1; j < ids.length; j++) {
      const res = collidePair(bodies[ids[i]!]!, bodies[ids[j]!]!);
      if (res.hit) {
        bodies[ids[i]!] = res.a;
        bodies[ids[j]!] = res.b;
        collisions++;
      }
    }
  }
  return {
    ...state,
    bodies,
    stats: { ...state.stats, collisions: state.stats.collisions + collisions },
  };
}

/**
 * The event fold, envelope-agnostic so the browser shell can share it:
 * state = events.reduce(applyEvent, initState()). Variants inject their own
 * step function via makeApplyEvent.
 */
export function makeApplyEvent(
  stepFn: (state: PhysicsState, dtMilli: number) => PhysicsState,
): (state: PhysicsState, e: PlainEvent) => PhysicsState {
  return (state, e) => applyWith(stepFn, state, e);
}

export const applyEvent = makeApplyEvent(step);

function applyWith(
  stepFn: (state: PhysicsState, dtMilli: number) => PhysicsState,
  state: PhysicsState,
  e: PlainEvent,
): PhysicsState {
  switch (e.name) {
    case "WorldCreated": {
      const p = e.payload as { width: number; height: number; gravityMilli: number };
      return { ...state, world: { width: p.width, height: p.height, gravityMilli: p.gravityMilli } };
    }
    case "BodySpawned": {
      if (!state.world) return state;
      const p = e.payload as { bodyId: string } & BodyRow;
      return {
        ...state,
        bodies: {
          ...state.bodies,
          [p.bodyId]: { x: p.x, y: p.y, vx: p.vx, vy: p.vy, r: p.r, restMilli: p.restMilli },
        },
        stats: { ...state.stats, spawned: state.stats.spawned + 1 },
      };
    }
    case "ImpulseApplied": {
      const p = e.payload as { bodyId: string; dvx: number; dvy: number };
      const body = state.bodies[p.bodyId];
      if (!body) return state;
      return {
        ...state,
        bodies: { ...state.bodies, [p.bodyId]: { ...body, vx: body.vx + p.dvx, vy: body.vy + p.dvy } },
      };
    }
    case "Tick": {
      const p = e.payload as { dtMilli: number };
      const next = stepFn(state, p.dtMilli);
      return { ...next, stats: { ...next.stats, ticks: next.stats.ticks + 1 } };
    }
    default:
      return state;
  }
}

/** Canonical serialization (sorted keys) — mirrors the verifier's, so the
 * browser and Node compute comparable state hashes. */
export function canonical(value: unknown): string {
  if (value === null || value === undefined) return "null";
  if (typeof value === "number") {
    if (!Number.isSafeInteger(value)) throw new Error(`float in physics state: ${value}`);
    return JSON.stringify(value);
  }
  if (typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((v) => canonical(v)).join(",")}]`;
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys
    .filter((k) => obj[k] !== undefined)
    .map((k) => `${JSON.stringify(k)}:${canonical(obj[k])}`)
    .join(",")}}`;
}
