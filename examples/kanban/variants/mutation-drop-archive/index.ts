/** @relstack pure */
/**
 * Seeded mutation (AC-4 corpus, "dropped branch"): the materializer no
 * longer handles CardArchived — archived cards stay visible.
 */
import type { Envelope } from "@relstack/core/envelope";
import type { PureZoneModule } from "@relstack/core/pure-zone";
import base from "../../src/pure/index.ts";
import { materializer as baseMaterializer } from "../../src/pure/materializer.ts";
import type { KanbanState } from "../../src/pure/state.ts";

const kanban: PureZoneModule<KanbanState> = {
  ...(base as PureZoneModule<KanbanState>),
  materializer: {
    init: baseMaterializer.init,
    apply: (state, e: Envelope) =>
      e.schema.name === "CardArchived" ? state : baseMaterializer.apply(state, e), // <- mutation
  },
};

export default kanban;
