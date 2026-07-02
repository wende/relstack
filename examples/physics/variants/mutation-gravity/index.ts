/** @relstack pure */
/**
 * Seeded mutation (AC-4 corpus, "off-by-one"): gravity integration gains one
 * milli-unit per tick. Tiny per step; the verifier localizes the first
 * divergent Tick and the compounding drift is plain in the delta.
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
    let { x, y, vx, vy } = b;
    vy += scaleTrunc(gravityMilli, dtMilli, 1000) + 1; // <- mutation
    x += scaleTrunc(vx, dtMilli, 1000);
    y += scaleTrunc(vy, dtMilli, 1000);
    const damp = (v: number) => -scaleTrunc(v, b.restMilli, 1000);
    if (x < b.r) {
      x = b.r + (b.r - x);
      vx = damp(vx);
    } else if (x > width - b.r) {
      x = width - b.r - (x - (width - b.r));
      vx = damp(vx);
    }
    if (y < b.r) {
      y = b.r + (b.r - y);
      vy = damp(vy);
    } else if (y > height - b.r) {
      y = height - b.r - (y - (height - b.r));
      vy = damp(vy);
    }
    x = Math.min(Math.max(x, b.r), width - b.r);
    y = Math.min(Math.max(y, b.r), height - b.r);
    bodies[id] = { ...b, x, y, vx, vy };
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
