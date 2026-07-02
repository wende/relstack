/**
 * L2 — boundary recording: the tap.
 *
 * A passive recorder that subscribes to the logs the islands already produce
 * (the sync server's committed stream, the server runtime's journal) and
 * appends every envelope to one history. It never sits in the request path.
 * `merged()` yields the causally ordered whole-system history; `toRel()` is
 * the flat `.rel` file the verifier consumes — replayable with no access to
 * the islands' native stores.
 */
import { mergeHistories, serializeRel, type Envelope } from "./envelope.ts";
import type { SyncServer } from "./clientLog.ts";
import type { ServerRuntime } from "./serverJournal.ts";

export class HistoryRecorder {
  private readonly events: Envelope[] = [];

  readonly record = (e: Envelope): void => {
    this.events.push(e);
  };

  tapSyncServer(server: SyncServer): this {
    server.onCommit(this.record);
    return this;
  }

  tapServerRuntime(runtime: ServerRuntime): this {
    runtime.onJournal(this.record);
    return this;
  }

  get size(): number {
    return this.events.length;
  }

  merged(): Envelope[] {
    return mergeHistories(this.events);
  }

  toRel(): string {
    return serializeRel(this.merged());
  }
}
