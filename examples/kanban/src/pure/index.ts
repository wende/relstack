/** @relstack pure */
import type { PureZoneModule } from "@relstack/core/pure-zone";
import { handlers } from "./handlers.ts";
import { invariants } from "./invariants.ts";
import { materializer } from "./materializer.ts";
import { kanbanEvents } from "./schemas.ts";
import type { KanbanState } from "./state.ts";

const kanban: PureZoneModule<KanbanState> = {
  name: "kanban",
  island: "server",
  events: kanbanEvents,
  materializer,
  handlers,
  invariants,
};

export default kanban;
