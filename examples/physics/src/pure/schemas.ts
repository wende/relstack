/** @relstack pure */
import { Schema } from "effect";
import { defineEvent } from "@relstack/core/schema";

const Int = Schema.Number.pipe(Schema.int());

export const WorldCreated = defineEvent(
  "WorldCreated",
  1,
  { width: Int, height: Int, gravityMilli: Int },
  "the simulation world exists; all quantities are integer milli-units (I1)",
);

export const BodySpawned = defineEvent(
  "BodySpawned",
  1,
  {
    bodyId: Schema.String,
    x: Int,
    y: Int,
    vx: Int,
    vy: Int,
    r: Int,
    restMilli: Int,
  },
  "a circle entered the world (user click in the canvas shell)",
);

export const ImpulseApplied = defineEvent(
  "ImpulseApplied",
  1,
  { bodyId: Schema.String, dvx: Int, dvy: Int },
  "recorded user input: a velocity kick to one body",
);

export const Tick = defineEvent(
  "Tick",
  1,
  { dtMilli: Int },
  "one fixed simulation step; time only advances through recorded ticks",
);

export const physicsEvents = [WorldCreated, BodySpawned, ImpulseApplied, Tick];
