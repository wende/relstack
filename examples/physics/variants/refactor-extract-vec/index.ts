/** @relstack pure */
/**
 * Behavior-preserving refactor (D1/AC-5): the per-axis wall handling is
 * extracted into a generic reflect helper and integration goes through small
 * vector helpers. Arithmetic is operation-for-operation identical to base,
 * so replay must verify EQUIVALENT.
 */
import type { Envelope } from "@relstack/core/envelope";
import type { Materializer, PureZoneModule } from "@relstack/core/pure-zone";
import { invariants } from "../../src/pure/invariants.ts";
import { physicsEvents } from "../../src/pure/schemas.ts";
import {
  collidePair,
  makeApplyEvent,
  initState,
  scaleTrunc,
  type BodyRow,
  type PhysicsState,
} from "../../src/pure/sim.ts";

interface Axis {
  pos: number;
  vel: number;
  bounced: boolean;
}

/** Reflect one axis against [r, limit - r] walls with restitution damping. */
function reflectAxis(pos: number, vel: number, r: number, limit: number, restMilli: number): Axis {
  const lo = r;
  const hi = limit - r;
  if (pos < lo) {
    return { pos: Math.min(Math.max(lo + (lo - pos), lo), hi), vel: -scaleTrunc(vel, restMilli, 1000), bounced: true };
  }
  if (pos > hi) {
    return { pos: Math.min(Math.max(hi - (pos - hi), lo), hi), vel: -scaleTrunc(vel, restMilli, 1000), bounced: true };
  }
  return { pos: Math.min(Math.max(pos, lo), hi), vel, bounced: false };
}

function integrate(b: BodyRow, dtMilli: number, gravityMilli: number): BodyRow {
  const vy = b.vy + scaleTrunc(gravityMilli, dtMilli, 1000);
  return {
    ...b,
    vy,
    x: b.x + scaleTrunc(b.vx, dtMilli, 1000),
    y: b.y + scaleTrunc(vy, dtMilli, 1000),
  };
}

function step(state: PhysicsState, dtMilli: number): PhysicsState {
  if (!state.world) return state;
  const { width, height, gravityMilli } = state.world;
  const ids = Object.keys(state.bodies).sort();

  const bodies: Record<string, BodyRow> = {};
  for (const id of ids) {
    const moved = integrate(state.bodies[id]!, dtMilli, gravityMilli);
    const ax = reflectAxis(moved.x, moved.vx, moved.r, width, moved.restMilli);
    const ay = reflectAxis(moved.y, moved.vy, moved.r, height, moved.restMilli);
    bodies[id] = { ...moved, x: ax.pos, vx: ax.vel, y: ay.pos, vy: ay.vel };
  }

  let collisions = 0;
  ids.forEach((idA, i) => {
    for (const idB of ids.slice(i + 1)) {
      const res = collidePair(bodies[idA]!, bodies[idB]!);
      if (!res.hit) continue;
      bodies[idA] = res.a;
      bodies[idB] = res.b;
      collisions++;
    }
  });

  return { ...state, bodies, stats: { ...state.stats, collisions: state.stats.collisions + collisions } };
}

const apply = makeApplyEvent(step);
const materializer: Materializer<PhysicsState> = {
  init: initState,
  apply: (state, e: Envelope) => apply(state, { name: e.schema.name, payload: e.payload }),
};

const physics: PureZoneModule<PhysicsState> = {
  name: "physics",
  island: "client",
  events: physicsEvents,
  materializer,
  invariants,
};

export default physics;
