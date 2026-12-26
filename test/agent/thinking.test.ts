import { expect, test } from "bun:test";
import { type ConversationView, LiveDoc } from "@earendil-works/pi-durable";
import { narrate } from "~/agent/transcript/narrate.ts";
import type { Terminal } from "~/console/terminal.ts";

test("redacted thinking is never passed on", async () => {
  const thought: string[] = [];
  const terminal = {
    streamsAnswers: true,
    thinking: (chunk: string) => thought.push(chunk),
    endThought() {},
    working() {},
    idle() {},
    showQueued() {},
  } as unknown as Terminal;
  const content = [
    { type: "thinking", thinking: "opaque", redacted: true },
    { type: "thinking", thinking: "plain" },
  ];
  const view = (docs: object) => ({ entries: [], docs }) as unknown as ConversationView;
  const live = { generation: { message: { content } } };
  await narrate(view({}), terminal).show(view({ [LiveDoc.definition.kind]: live }));
  expect(thought).toEqual(["plain"]);
});
