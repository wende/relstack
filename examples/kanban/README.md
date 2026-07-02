# Kanban (server island)

A REST kanban board where every domain change is an event emitted by a
journaled handler, board state is a pure fold, and the card-color "palette
service" is an external boundary — recorded live, served from the journal on
replay.

```bash
npx tsx examples/kanban/src/shell/server.ts     # REST API on :4001

curl -s -X POST :4001/boards -d '{"boardId":"b1","name":"Launch","columns":[{"columnId":"todo","name":"To do","wipLimit":10},{"columnId":"doing","name":"Doing","wipLimit":3}]}'
curl -s -X POST :4001/cards -d '{"cardId":"c1","boardId":"b1","columnId":"todo","title":"Ship it"}'
curl -s -X POST :4001/cards/c1/move -d '{"toColumnId":"doing"}'
curl -s :4001/boards/b1
curl -s :4001/history            # the whole-system .rel export
```

Verify against the committed reference history:

```bash
npx tsx packages/verify/src/cli.ts --history examples/kanban/history/reference.rel \
  --base examples/kanban/src/pure --candidate examples/kanban/variants/refactor-extract-validation
# EQUIVALENT

npx tsx packages/verify/src/cli.ts --history examples/kanban/history/reference.rel \
  --base examples/kanban/src/pure --candidate examples/kanban/variants/mutation-wip-limit
# DIVERGENT: the recorded history contains operations at exactly count == wipLimit
```

Variants: `refactor-extract-validation`, `refactor-rename` (EQUIVALENT);
`mutation-wip-limit` (journal mismatch), `mutation-drop-archive` (state),
`mutation-cover-color` and `mutation-column-order` (boundary-only — final
state coincides, caught by the emitted-event cross-check).
