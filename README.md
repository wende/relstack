# RELStack PoC

A proof of concept of **RELStack** — a Replayable Event Log architecture in which
every state transition is an immutable event in a causally ordered log, every
side effect is recorded at a system boundary, and any refactor can be verified
by **deterministic replay of recorded history against two versions of the code**:

```
verify(history, codeA, codeB) → EQUIVALENT | DIVERGENT(report)
```

This repo implements the six architecture layers as a self-contained TypeScript
mini-stack (see the white paper / PoC spec in `docs/`), plus a test suite for
the scaled acceptance criteria and three minimal example applications.

## Layout

| Path | What it is |
|---|---|
| `packages/core` | **L0** envelope + causal order, **L1** island logs (mini-LiveStore client store, mini-Restate journaled handlers), **L2** boundary recording tap, **L3** runtime sandbox, **L5** schemas/upcasters/invariants on Effect Schema |
| `packages/lint` | **L3** static checker: `relstack-lint`, purity rules over pure zones, agent-consumable JSON diagnostics |
| `packages/verify` | **L4** the verifier CLI: hermetic replay-diff with divergence localization and expected-divergence declarations |
| `examples/kanban` | REST kanban board — server island, journaled handlers, palette-service boundary |
| `examples/chat` | group chat — multi-client offline sync/rebase, link-preview server island, v1→v2 schema migration |
| `examples/physics` | canvas 2D physics — fixed-point integer simulation, same pure module in Node and browser, bit-identical replay |
| `tests/acceptance` | AC-1…AC-14 (scaled corpora; see `docs/FINDINGS.md` for what was skipped and why) |
| `docs/spec/*.json` | **L5** agent-readable spec exports (`npm run spec:export`) |

## Quickstart

```bash
npm install
npm test              # unit + acceptance suites (AC-1..AC-14)
npm run typecheck
npm run lint:pure     # relstack-lint over all example pure zones
```

## The five demonstrations

**D1 — replay-diff works** (behavior-preserving vs semantic change):

```bash
npx tsx packages/verify/src/cli.ts \
  --history examples/kanban/history/reference.rel \
  --base examples/kanban/src/pure \
  --candidate examples/kanban/variants/refactor-extract-validation   # → EQUIVALENT

npx tsx packages/verify/src/cli.ts \
  --history examples/physics/history/reference.rel \
  --base examples/physics/src/pure \
  --candidate examples/physics/variants/mutation-rounding            # → DIVERGENT,
                                                # localized to the first affected Tick
```

**D2 — whole-system hermetic replay.** The chat history spans three clients
(offline edits, rebase), a server island, and recorded boundary calls; replay
never contacts the preview service:

```bash
npx tsx packages/verify/src/cli.ts \
  --history examples/chat/history/reference.rel \
  --base examples/chat/src/pure \
  --candidate examples/chat/variants/refactor-merge-materializers    # → EQUIVALENT
```

**D3 — enforcement.** Static lint catches direct impurities; the runtime
sandbox catches what lint can't see:

```bash
npm run lint:pure                                          # clean pure zones
npx tsx packages/lint/src/cli.ts tests/fixtures/impure     # 13/13 rejected, exit 1
npx vitest run tests/acceptance/enforcement.test.ts        # AC-8 + AC-9 (adversarial)
```

**D4 (flavor) — replay catches what test suites miss.** The chat mutations
(first-edit-wins, idempotent reactions) are indistinguishable from base on any
single-edit/single-reaction test, and are caught only by replaying the recorded
offline-rebase interleavings — see `examples/chat/test/chat.test.ts`.

**D5 — managed evolution.** A v1→v2 schema migration replays via a pure
upcaster, and an intentional behavior change ships with a declaration:

```bash
npx tsx packages/verify/src/cli.ts \
  --history examples/physics/history/reference.rel \
  --base examples/physics/src/pure \
  --candidate examples/physics/variants/change-sticky-walls \
  --declarations examples/physics/variants/change-sticky-walls/declaration.json
# → DIVERGENT, observed ⊆ declared — exits 0
```

## Running the apps

```bash
npx tsx examples/kanban/src/shell/server.ts    # REST on :4001 (curl examples in the file)
npx tsx examples/chat/src/shell/server.ts      # chat UI on :4002
npm run serve -w @relstack-examples/physics    # canvas on :4003 — click to spawn,
                                               # export .rel, replay it in Node:
npx tsx examples/physics/replay.ts ~/Downloads/browser-session.rel
```

## Time Machine

`@relstack/replay` is the shared replay core (extracted from the verifier,
which now consumes it): `openTimeline(history, pureZone)` gives a scrubbable
`Timeline` — `replayTo(n)` reconstructs the materialized state after the
first *n* causally ordered envelopes, hermetically, with boundary events
served from the log and never re-executed. `fork(n)` opens an ephemeral,
local-only branch (`append` / `state` / `discard`); appends that would cross
a live boundary throw `BoundaryBlockedError`. Scrubbing is naive
replay-from-genesis; forward stepping reuses a memo behind `replayTo`.

The chat and kanban shells embed a devtool timeline (slider, prev/next
stepping, jump-to-head, event inspector, invariant panel) backed by
`GET /time-machine`, `/time-machine/state?position=N` and
`/time-machine/diff?from=A&to=B`; away from head the UI is read-only while
the live app keeps committing. The physics page has the same timeline
client-side over its in-browser eventlog.

## Regenerating artifacts

Reference histories, fixtures and pinned hashes are committed and
bit-reproducible (`npm run histories` must leave `git diff` empty — CI enforces
this on Linux *and* macOS, which is the AC-2 cross-platform gate).

## Findings

`docs/FINDINGS.md` answers the PoC's four research questions (Q1–Q4) with
pointers to the evidence, and documents scaled-down/skipped criteria.
