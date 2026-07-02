/** @relstack pure */
import type { PureZoneModule } from "@relstack/core/pure-zone";
import { handlers } from "./handlers.ts";
import { invariants } from "./invariants.ts";
import { materializer } from "./materializer.ts";
import { chatEvents, chatUpcasters } from "./schemas.ts";
import type { ChatState } from "./state.ts";

const chat: PureZoneModule<ChatState> = {
  name: "chat",
  island: "client",
  events: chatEvents,
  upcasters: chatUpcasters,
  materializer,
  handlers,
  invariants,
};

export default chat;
