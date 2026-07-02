/** @relstack pure */
/**
 * Seeded semantic mutation (AC-4 corpus): wall restitution damping rounds
 * half-away-from-zero instead of truncating toward zero. A one-milli-unit
 * difference on some bounces — invisible to eyeball tests, compounding over
 * trajectories. The verifier must localize the first divergent Tick.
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

function scaleRound(value: number, num: number, den: number): number {
  const product = value * num;
  const sign = product < 0 ? -1 : 1;
  return sign * Math.floor((Math.abs(product) + Math.floor(den / 2)) / den); // <- mutation
}

function stepBody(b: BodyRow, dtMilli: number, world: NonNullable<PhysicsState["world"]>): BodyRow {
  let { x, y, vx, vy } = b;
  const { width, height, gravityMilli } = world;

  vy += scaleTrunc(gravityMilli, dtMilli, 1000);
  x += scaleTrunc(vx, dtMilli, 1000);
  y += scaleTrunc(vy, dtMilli, 1000);

  const damp = (v: number) => -scaleRound(v, b.restMilli, 1000); // <- mutation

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
  return { ...b, x, y, vx, vy };
}

function step(state: PhysicsState, dtMilli: number): PhysicsState {
  if (!state.world) return state;
  const ids = Object.keys(state.bodies).sort();
  const bodies: Record<string, BodyRow> = {};
  for (const id of ids) bodies[id] = stepBody(state.bodies[id]!, dtMilli, state.world);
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
