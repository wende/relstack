/** @relstack pure */
/**
 * AC-13's planted extra regression: the same intentional sticky-walls change
 * as ../change-sticky-walls, but the diff also (accidentally) counts
 * impulses as spawns. Verified with the same declaration.json — the spawn
 * counter divergence is NOT declared, so the verifier must flag the run as
 * containing UNDECLARED divergence.
 */
import type { Envelope } from "@relstack/core/envelope";
import type { Materializer, PureZoneModule } from "@relstack/core/pure-zone";
import { invariants } from "../../src/pure/invariants.ts";
import { physicsEvents } from "../../src/pure/schemas.ts";
import { makeApplyEvent, initState, type PhysicsState } from "../../src/pure/sim.ts";
import { stickyStep } from "../change-sticky-walls/index.ts";

const applySticky = makeApplyEvent(stickyStep);

const materializer: Materializer<PhysicsState> = {
  init: initState,
  apply: (state, e: Envelope) => {
    const next = applySticky(state, { name: e.schema.name, payload: e.payload });
    if (e.schema.name === "ImpulseApplied" && state.bodies[(e.payload as { bodyId: string }).bodyId]) {
      // <- the planted regression: impulses bump the spawn counter
      return { ...next, stats: { ...next.stats, spawned: next.stats.spawned + 1 } };
    }
    return next;
  },
};

const physics: PureZoneModule<PhysicsState> = {
  name: "physics",
  island: "client",
  events: physicsEvents,
  materializer,
  invariants,
};

export default physics;
