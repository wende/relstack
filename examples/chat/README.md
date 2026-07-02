# Chat (client islands + server island)

A group chat with three simulated clients on LiveStore-style local logs:
offline divergence, sync through a sequencer, rebase to a converged order.
The server island watches synced messages and attaches link previews fetched
from an external service (recorded boundary), emitting into the same sync log
the clients rebase on — one causal spine across both islands.

```bash
npx tsx examples/chat/src/shell/server.ts     # minimal web UI on :4002
```

The interesting histories:

- `history/reference.rel` — 2,022 events including three offline-conflict
  episodes (concurrent edits + duplicate reactions on the same message).
- `history/legacy-v1.rel` — recorded before the `MessageSent` v2 migration;
  replays through the pure v1→v2 upcaster (AC-12).
- `fixtures/production-state.json` — what production actually reached; replay
  must reproduce it byte-for-byte (AC-11).

The D4-flavored demo: `variants/mutation-first-edit-wins` and
`variants/mutation-reaction-set` pass a conventional single-edit /
single-reaction test *identically to base* — only replay of the recorded
rebase interleavings exposes them, localized to the conflict-episode messages:

```bash
npx tsx packages/verify/src/cli.ts --history examples/chat/history/reference.rel \
  --base examples/chat/src/pure --candidate examples/chat/variants/mutation-first-edit-wins
```
