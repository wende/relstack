import { Schema } from "effect";
import { describe, expect, it } from "vitest";
import { ENVELOPE_VERSION, type Envelope } from "@relstack/core/envelope";
import { SchemaRegistry, SchemaValidationError, defineEvent, type Upcaster } from "@relstack/core/schema";

const MessageSentV1 = defineEvent("MessageSent", 1, {
  messageId: Schema.String,
  text: Schema.String,
});
const MessageSentV2 = defineEvent("MessageSent", 2, {
  messageId: Schema.String,
  text: Schema.String,
  replyTo: Schema.NullOr(Schema.String),
});
const upcaster: Upcaster = {
  event: "MessageSent",
  fromV: 1,
  description: "v2 adds replyTo, defaulting to null",
  up: (payload) => ({ ...(payload as object), replyTo: null }),
};

describe("schema registry (L5)", () => {
  it("validates payloads against the versioned schema", () => {
    const reg = new SchemaRegistry([MessageSentV2]);
    expect(() => reg.validate("MessageSent", 2, { messageId: "m1" })).toThrow(SchemaValidationError);
    expect(reg.validate("MessageSent", 2, { messageId: "m1", text: "hi", replyTo: null })).toEqual({
      messageId: "m1",
      text: "hi",
      replyTo: null,
    });
  });

  it("upcasts old envelopes through the pure upcaster chain", () => {
    const reg = new SchemaRegistry([MessageSentV1, MessageSentV2], [upcaster]);
    const old: Envelope = {
      env: ENVELOPE_VERSION,
      id: "X",
      clock: { lamport: 1, origin: "client:a" },
      schema: { name: "MessageSent", v: 1 },
      provenance: "client-log",
      payload: { messageId: "m1", text: "hi" },
    };
    const upcast = reg.upcast(old);
    expect(upcast.schema.v).toBe(2);
    expect(upcast.payload).toEqual({ messageId: "m1", text: "hi", replyTo: null });
    expect(old.schema.v).toBe(1); // immutable input
  });

  it("fails loudly when an upcaster is missing", () => {
    const reg = new SchemaRegistry([MessageSentV1, MessageSentV2]);
    const old: Envelope = {
      env: ENVELOPE_VERSION,
      id: "X",
      clock: { lamport: 1, origin: "client:a" },
      schema: { name: "MessageSent", v: 1 },
      provenance: "client-log",
      payload: { messageId: "m1", text: "hi" },
    };
    expect(() => reg.upcast(old)).toThrow(/missing upcaster/);
  });

  it("exports an agent-readable spec", () => {
    const reg = new SchemaRegistry([MessageSentV1, MessageSentV2], [upcaster]);
    const spec = reg.exportSpec([
      { id: "I1", description: "no floats", check: () => [] },
    ]) as { spec: string; events: { name: string; latest: number; fields: string[] }[]; invariants: { id: string }[] };
    expect(spec.spec).toBe("relstack-spec/v1");
    expect(spec.events[0]).toMatchObject({ name: "MessageSent", latest: 2 });
    expect(spec.events[0]!.fields).toEqual(["messageId", "replyTo", "text"]);
    expect(spec.invariants).toEqual([{ id: "I1", description: "no floats" }]);
  });
});
