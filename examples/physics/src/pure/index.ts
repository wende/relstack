/** @relstack pure */
import type { Envelope } from "@relstack/core/envelope";
import type { Materializer, PureZoneModule } from "@relstack/core/pure-zone";
import { invariants } from "./invariants.ts";
import { physicsEvents } from "./schemas.ts";
import { applyEvent, initState, type PhysicsState } from "./sim.ts";

const materializer: Materializer<PhysicsState> = {
  init: initState,
  apply: (state, e: Envelope) => applyEvent(state, { name: e.schema.name, payload: e.payload }),
};

const physics: PureZoneModule<PhysicsState> = {
  name: "physics",
  island: "client",
  events: physicsEvents,
  materializer,
  invariants,
};

export default physics;
