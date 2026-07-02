/** @relstack pure */
import type { Invariant } from "@relstack/core/schema";
import type { PhysicsState } from "./sim.ts";

export const invariants: Invariant[] = [
  {
    id: "PH-I1",
    description: "all body quantities are integers (no floats in domain state)",
    check: ({ state }) => {
      const s = state as PhysicsState;
      const violations: string[] = [];
      for (const [id, b] of Object.entries(s.bodies)) {
        for (const [k, v] of Object.entries(b)) {
          if (!Number.isSafeInteger(v)) violations.push(`body ${id}.${k} is not an integer: ${v}`);
        }
      }
      return violations;
    },
  },
  {
    id: "PH-I2",
    description: "every body stays inside the world bounds",
    check: ({ state }) => {
      const s = state as PhysicsState;
      if (!s.world) return [];
      const { width, height } = s.world;
      return Object.entries(s.bodies)
        .filter(([, b]) => b.x < b.r || b.x > width - b.r || b.y < b.r || b.y > height - b.r)
        .map(([id, b]) => `body ${id} out of bounds at (${b.x}, ${b.y})`);
    },
  },
  {
    id: "PH-I3",
    description: "no impulse for a body that was never spawned",
    check: ({ events }) => {
      const spawned = new Set<string>();
      const violations: string[] = [];
      for (const e of events) {
        const p = e.payload as { bodyId?: string };
        if (e.schema.name === "BodySpawned" && p.bodyId) spawned.add(p.bodyId);
        else if (e.schema.name === "ImpulseApplied" && p.bodyId && !spawned.has(p.bodyId)) {
          violations.push(`ImpulseApplied to unknown body ${p.bodyId}`);
        }
      }
      return violations;
    },
  },
  {
    id: "PH-I4",
    description: "the tick counter equals the number of Tick events",
    check: ({ events, state }) => {
      const s = state as PhysicsState;
      const ticks = events.filter((e) => e.schema.name === "Tick").length;
      return s.stats.ticks === ticks ? [] : [`stats.ticks=${s.stats.ticks}, Tick events=${ticks}`];
    },
  },
];
