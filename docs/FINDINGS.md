# PoC Findings

This report answers the four research questions from the PoC spec (§1) with
evidence from this repository, and gives an honest accounting of the
simplifications, the scaled corpora, and the criteria that were not run.

The PoC deliberately swaps the spec's vendor stack (LiveStore + Restate) for
in-repo mini-implementations with the same shapes — a client event log with
offline sync/rebase, and a journaled handler runtime with steps served from
the journal on replay. Effect (the real npm package) provides the schema layer
as specified. This trade was made so the whole experiment runs from a clean
checkout with zero external services; the architectural questions are about
the *composition*, which the mini-stack reproduces faithfully. What it cannot
answer is vendor-specific risk (spec §8 R1/R2): whether the real LiveStore
eventlog and the real Restate journal expose enough surface to be tapped this
way. That remains open.

## Q1 — Can one envelope unify a client event log and a server journal into one causally ordered history?

**Yes.** The `relstack-envelope/v1` envelope (`packages/core/src/envelope.ts`)
wraps client commits, server journal entries, and boundary request/response
pairs; total order is (lamport, origin, id) with deterministic tie-breaking.
Evidence:

- The chat reference history (`examples/chat/history/reference.rel`, 2,022
  events) carries all three provenance classes — `client-log`,
  `server-journal`, `boundary:preview` — in one flat `.rel` file.
- **AC-10** (`tests/acceptance/composition.test.ts`): after export, the
  native stores are discarded and replay proceeds from the flat file alone —
  including reconstruction of every handler invocation
  (`extractInvocations`) with journaled steps.
- **AC-11**: the two/three-client offline+rebase session replays to the
  byte-identical production state fixture.

One design point worth carrying forward: when the server island emits domain
events, giving them clocks from the *client sync log* (the `EmitSink` in
`serverJournal.ts`) rather than the server's own lamport domain made
whole-system ordering unambiguous. Two clock domains, one order — the merge
is trivial exactly when every domain event goes through one sequencer, which
is the PoC's documented simplification (spec §2, R3).

## Q2 — Can purity of state-derivation code be *enforced*, not assumed?

**Yes, with the two-layer scheme the spec prescribes.**

- Static (`packages/lint`): 13/13 direct impurity injections rejected with
  structured JSON diagnostics and suggested rewrites (**AC-8**,
  `tests/fixtures/impure`). The suppression comment is itself a violation.
  Transitive closure over imports is enforced: importing a non-pure module
  from a pure zone is an error.
- Runtime (`packages/core/src/sandbox.ts`): three adversarial impurities
  built specifically to evade lint (computed global lookup, impurity inside a
  pure-marked helper dependency, computed method dispatch) all throw
  `PurityViolation` during sandboxed replay (**AC-9**). Nothing diverges
  silently.

The honest caveat: the static allowlist (`effect`, `@relstack/core`) is a
trusted computing base, exactly as the white paper's §4.3 warns about
adapters. The sandbox is what actually carries the guarantee; lint exists to
make violations cheap to find before replay time.

## Q3 — Does replay-diff work as a verification primitive?

**Yes — this is the strongest result of the PoC.**

- **Detection (AC-4):** 9/9 seeded semantic mutations across the three
  examples report `DIVERGENT` (comparison flips, dropped branches, altered
  rounding, emit-order swaps, off-by-ones).
- **No false positives (AC-5):** 6/6 behavior-preserving refactors
  (extraction, renames, dead-code removal, materializer consolidation) report
  `EQUIVALENT` with zero divergences.
- **Localization (AC-6):** every mutation is attributed to the correct island
  and code path; state divergences name the first divergent event by causal
  position (e.g. the physics rounding mutation is localized to Tick #187 of
  1,200).
- **The boundary cross-check earns its keep (AC-7):** two mutations
  (`kanban/mutation-cover-color`, `kanban/mutation-column-order`) produce
  *identical final state* and are caught only because emitted events are
  compared — evidence that state diffing alone is not enough.
- **Determinism (AC-1/AC-3):** 10× replays are hash-identical and complete
  with all network entry points stubbed to throw. **AC-2** runs the same
  pinned-hash assertions on Linux and macOS in CI, plus a stronger check:
  regenerating all histories must be byte-identical (`npm run histories` +
  `git diff --exit-code`).
- **Speed (AC-14):** six full replay-diffs over ~3,600 events complete in
  ~3 s on the dev container — two orders of magnitude inside the 60 s budget.
  At this scale the "fast enough for CI on every PR" claim is easy; the spec's
  10k-event bar would still pass comfortably, but nothing here exercises
  compaction or snapshotting (a stated non-goal).

Notable qualitative finding: for mutations in *handlers* (not materializers),
divergence usually surfaces first as a **journal-structure mismatch** ("code
requested step `palette` beyond end of journal") — the candidate asks the
world different questions than production did. That failure mode is loud,
precise, and appeared before any state diff — a property the spec did not
predict but that makes reports easier to act on.

## Q4 — Does the verifier function as an oracle in an agentic loop?

**Not run** (see below), but the PoC includes the mechanism-level evidence the
experiment would build on: `examples/chat` contains two mutations that are
*provably invisible to conventional tests* — the test file itself demonstrates
that a single-edit unit test passes identically on base and mutant — and are
caught only by replaying the recorded offline-rebase interleavings
(`examples/chat/test/chat.test.ts`, "D4 flavor"). This is exactly the class of
regression AC-16 plants. What is missing is the controlled two-condition agent
harness, which requires driving a live coding agent repeatedly and was out of
scope for this build.

## Scaled and skipped criteria

| Criterion | Status |
|---|---|
| AC-1 determinism | **Pass**, scaled: 10 replay loops (spec: 100), 2,022-event max history (spec: ≥10,000) |
| AC-2 cross-platform | **In CI** (ubuntu + macos matrix, pinned hashes + byte-identical history regeneration); not verifiable from a single container |
| AC-3 hermetic replay | **Pass** — network entry points stubbed in-process (spec asks for an OS-level deny-all namespace; not available in the build environment) |
| AC-4 mutation detection | **Pass**, scaled: 9 example mutations + 2 toy mutations in verifier unit tests (spec: ≥40) |
| AC-5 false positives | **Pass**, scaled: 6 refactors + 1 toy (spec: ≥20) |
| AC-6 localization | **Pass** for all detected mutations |
| AC-7 boundary cross-check | **Pass** (two state-coincident mutations caught) |
| AC-8 static catch rate | **Pass**: 13/13, zero suppressions |
| AC-9 runtime backstop | **Pass**: 3/3 adversarial |
| AC-10 round-trip | **Pass** (native stores discarded before replay) |
| AC-11 concurrent-edit determinism | **Pass** (byte-identical to production fixture) |
| AC-12 migration | **Pass** (v1 history through v2 code via pure upcaster; upcaster lint-checked) |
| AC-13 declarations | **Pass** (observed ⊆ declared, planted regression flagged UNDECLARED) |
| AC-14 replay speed | **Pass** (~3 s ≪ 60 s) |
| AC-15 recording overhead | **Skipped** (*should*): the tap is passive by construction here; a meaningful benchmark needs the real vendor stack |
| AC-16/17 oracle experiment | **Skipped**: requires a controlled live-agent harness; the interleaving-dependent plants it needs are built and demonstrated |

## Time Machine (interactive replay)

The verifier's replay path is extracted into `@relstack/replay`
(`openTimeline` / `replayTo` / `scan` / `fork` / `diff`); the verifier is a
consumer of the core (TM-M1) and all acceptance criteria still pass. The
chat and kanban shells expose the timeline as an in-app devtool; branching
(fork / append / block-at-boundary / discard) is implemented at core level
with TM-3/TM-4/TM-8-shaped tests in `packages/replay/test/timeline.test.ts`.

Measured scrub latencies (2,022-event chat reference history, container
hardware): replay-on-release to any position ≤ ~0.9 s, forward single-event
stepping ~1 ms amortized via the forward memo behind `replayTo` — within the
TM-6 budget (≤ 5 s / ≤ 100 ms) with room for the spec's ≥10,000-event scale.
The load-bearing lesson for v2: hashing every intermediate state during a
scrub is quadratic in state size (an early cut took ~6 s per scrub at this
scale); state hashes must be computed lazily per requested position, and
checkpointing remains the designed answer beyond reference scale (TM-R2).

Not built here: the standalone `.rel` viewer (TM-M2) and verifier-report
jump (TM-9); branch UI in the shells (branches exist only at the core API);
whole-system/server-island timeline (later phase by spec §3.5).

## Known limitations carried by design

- **Golden master, not proof** (white paper Limit 1): nothing here verifies
  behavior on inputs absent from history.
- **Total order at the sequencer** (R3): genuinely concurrent cross-island
  events are ordered at sync points; the envelope records that order rather
  than discovering a finer one.
- **Sequential invocations**: the journal reconstruction assumes handler
  invocations do not interleave, which holds for these examples and is checked
  by construction in the recorder.
- **In-process sandbox**: global-patching stops same-process nondeterminism;
  it is not an OS sandbox. The two enforcement layers are complementary, not
  redundant — AC-9 exists precisely because lint alone is insufficient.
