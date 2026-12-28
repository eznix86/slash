import { expect, test } from "bun:test";
import type { ContextView } from "@earendil-works/pi-durable";
import { contextParts } from "~/agent/usage/context-parts.ts";

const usage = (input: number) => ({ input, output: 0, cacheRead: 0, cacheWrite: 0 });
const text = (length: number) => "x".repeat(length);
const user = (length: number) => ({ role: "user", content: text(length), timestamp: 0 });

function answer(input: number, ...content: object[]) {
  return { role: "assistant", stopReason: "stop", usage: usage(input), content, timestamp: 0 };
}

function viewOf(head: number | undefined, entries: { id: number; kind: string; message: object }[]) {
  return {
    head: head === undefined ? undefined : { id: head },
    entries: entries.map(({ id, kind, message }) => ({ id, kind, model: [message] })),
    contributions: entries.map(({ message }) => [message]),
  } as unknown as ContextView;
}

const call = { type: "toolCall", id: "1", name: "bash", arguments: { command: "bun test" } };
const result = { role: "toolResult", toolCallId: "1", toolName: "bash", content: [{ type: "text", text: text(7000) }] };

const conversation = [
  { id: 1, kind: "pi.user", message: user(350) },
  { id: 2, kind: "app.todos", message: user(700) },
  { id: 3, kind: "pi.assistant", message: answer(100, { type: "thinking", thinking: text(35) }, call) },
  { id: 4, kind: "pi.tool-result", message: result },
  { id: 5, kind: "pi.assistant", message: answer(10_000, { type: "text", text: text(70) }) },
];

test("the parts add up to the measured total, and the notes are apart from your messages", () => {
  const { total, isMeasured, parts } = contextParts(viewOf(undefined, conversation), []);
  expect(isMeasured).toBe(true);
  expect(total).toBe(10_000);
  expect(parts.map(({ part }) => part)).toEqual(["results", "notes", "yours", "answers", "thinking", "calls"]);
  expect(Math.abs(parts.reduce((sum, { tokens }) => sum + tokens, 0) - total)).toBeLessThan(parts.length);
});

test("the largest items are named by their call or their text", () => {
  const { largest } = contextParts(viewOf(undefined, conversation), []);
  expect(largest[0]).toMatchObject({ kind: "call", name: "bash", args: { command: "bun test" } });
  expect(largest.map(({ kind }) => kind)).toEqual(["call", "note", "yours", "answer"]);
});

test("after a compaction the kept answers do not measure, and the estimate is used", () => {
  const compacted = viewOf(6, [{ id: 6, kind: "pi.compaction", message: user(350) }, ...conversation.slice(4)]);
  const { total, isMeasured, parts } = contextParts(compacted, []);
  expect(isMeasured).toBe(false);
  expect(total).toBe(120);
  expect(parts.map(({ part }) => part)).toEqual(["summaries", "answers"]);
});

test("instructions and tool definitions are parts of their own", () => {
  const system = { role: "system" as const, content: text(70), toolsAdded: [{ name: "bash" }] as never, timestamp: 0 };
  const { parts } = contextParts(viewOf(undefined, []), [system]);
  expect(parts.map(({ part }) => part).sort()).toEqual(["instructions", "tools"]);
});
