/** @relstack pure */
/**
 * Behavior-preserving refactor (AC-5 corpus, "dead-code removal"): the base
 * sim's unused bounce counter is gone and the wall handling is condensed —
 * arithmetic unchanged.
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

function step(state: PhysicsState, dtMilli: number): PhysicsState {
  if (!state.world) return state;
  const { width, height, gravityMilli } = state.world;
  const ids = Object.keys(state.bodies).sort();
  const bodies: Record<string, BodyRow> = {};
  for (const id of ids) {
    const b = state.bodies[id]!;
    const vy0 = b.vy + scaleTrunc(gravityMilli, dtMilli, 1000);
    let x = b.x + scaleTrunc(b.vx, dtMilli, 1000);
    let y = b.y + scaleTrunc(vy0, dtMilli, 1000);
    let vx = b.vx;
    let vy = vy0;
    if (x < b.r) {
      x = b.r + (b.r - x);
      vx = -scaleTrunc(vx, b.restMilli, 1000);
    } else if (x > width - b.r) {
      x = width - b.r - (x - (width - b.r));
      vx = -scaleTrunc(vx, b.restMilli, 1000);
    }
    if (y < b.r) {
      y = b.r + (b.r - y);
      vy = -scaleTrunc(vy, b.restMilli, 1000);
    } else if (y > height - b.r) {
      y = height - b.r - (y - (height - b.r));
      vy = -scaleTrunc(vy, b.restMilli, 1000);
    }
    bodies[id] = {
      ...b,
      x: Math.min(Math.max(x, b.r), width - b.r),
      y: Math.min(Math.max(y, b.r), height - b.r),
      vx,
      vy,
    };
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
