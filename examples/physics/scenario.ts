/**
 * Generates the physics reference history: one world, 12 bodies, recorded
 * user impulses, and 1200 fixed ticks — ~1230 events, all integer payloads.
 * The recorded history *is* the simulation; replaying it anywhere yields a
 * bit-identical world.
 *
 *   tsx examples/physics/scenario.ts
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { HistoryRecorder } from "@relstack/core/boundary";
import { ClientStore, SyncServer } from "@relstack/core/client-log";
import { stateHash } from "@relstack/core/canonical";
import { createIdGen } from "@relstack/core/envelope";
import { makeRegistry } from "@relstack/core/pure-zone";
import physics from "./src/pure/index.ts";
import type { PhysicsState } from "./src/pure/sim.ts";

export function runScenario() {
  const registry = makeRegistry(physics);
  const sync = new SyncServer();
  const recorder = new HistoryRecorder().tapSyncServer(sync);
  const sim = new ClientStore<PhysicsState>("sim", registry, physics.materializer, createIdGen("physics-reference"));

  sim.commit("WorldCreated", { width: 800_000, height: 600_000, gravityMilli: 1200 });

  // 12 bodies with varied kinematics and restitution. Integer milli-units.
  for (let i = 0; i < 12; i++) {
    sim.commit("BodySpawned", {
      bodyId: `b-${String(i).padStart(2, "0")}`,
      x: 60_000 + i * 56_000,
      y: 40_000 + (i % 4) * 120_000,
      vx: (i % 2 === 0 ? 1 : -1) * (18_000 + i * 7_000),
      vy: (i % 3 === 0 ? -1 : 1) * (9_000 + i * 5_000),
      r: 14_000 + (i % 5) * 4_000,
      restMilli: 700 + (i % 6) * 50,
    });
  }

  // 1200 ticks at a fixed 16ms, with recorded impulses sprinkled in — the
  // "user input" of the canvas shell, replayable like everything else.
  for (let t = 0; t < 1200; t++) {
    if (t % 150 === 60) {
      const target = `b-${String((t / 30) % 12).padStart(2, "0")}`;
      sim.commit("ImpulseApplied", { bodyId: target, dvx: t % 300 === 60 ? 45_000 : -38_000, dvy: -52_000 });
    }
    sim.commit("Tick", { dtMilli: 16 });
    if (t % 100 === 99) sim.sync(sync);
  }
  sim.sync(sync);
  return { recorder, sim };
}

const isMain = process.argv[1] && import.meta.url.endsWith(process.argv[1].split("/").pop()!);
if (isMain) {
  const { recorder, sim } = runScenario();
  const dir = join(import.meta.dirname, "history");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "reference.rel"), recorder.toRel());
  const state = sim.state();
  console.log(
    `physics reference history: ${recorder.size} events, ${state.stats.ticks} ticks, ` +
      `${state.stats.collisions} collisions, state hash ${stateHash(state)}`,
  );
}
