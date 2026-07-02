# Physics (canvas 2D, idempotent)

A 2D physics world where **the event log is the simulation**: gravity ticks,
spawns and impulses are events; the world is a pure fold in fixed-point
integer math (milli-units, integer sqrt, truncating division — no floats in
domain state, so replay is bit-identical across JS engines and platforms).

The same `src/pure/sim.ts` runs in Node (verification) and in the browser
(rendering) — `tsc` output is served directly, no bundler:

```bash
npm run serve -w @relstack-examples/physics    # canvas on :4003
```

Click to spawn bodies (velocities derive from the event counter, not
`Math.random`), watch the state hash update, export the session as a `.rel`
file, then fold the identical log in Node:

```bash
npx tsx examples/physics/replay.ts ~/Downloads/browser-session.rel
# prints the same sha256 the browser showed — that's the idempotency demo
```

Verification demos:

```bash
# rounding mutation: localized to the first divergent Tick
npx tsx packages/verify/src/cli.ts --history examples/physics/history/reference.rel \
  --base examples/physics/src/pure --candidate examples/physics/variants/mutation-rounding

# intentional change shipped with an expected-divergence declaration (AC-13)
npx tsx packages/verify/src/cli.ts --history examples/physics/history/reference.rel \
  --base examples/physics/src/pure --candidate examples/physics/variants/change-sticky-walls \
  --declarations examples/physics/variants/change-sticky-walls/declaration.json
```
