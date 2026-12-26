import { expect, test } from "bun:test";
import type { ConversationView, EntryRecord } from "@earendil-works/pi-durable";
import { createStatusReader } from "~/agent/activity-status.ts";

const usage = (input: number, output: number) => ({ input, output, cacheRead: 0, cacheWrite: 0 });

const answer = (id: number, input: number) =>
  ({
    id,
    kind: "pi.assistant",
    model: [{ role: "assistant", stopReason: "stop", usage: usage(input, 10) }],
  }) as unknown;

const view = (entries: unknown[], generation?: unknown) =>
  ({ entries: entries as EntryRecord[], docs: { "pi.live": { generation } } }) as unknown as ConversationView;

const read = createStatusReader({ input: 0, output: 0 }, 1_000_000);

test("the size is that of the latest request, not a sum", () => {
  expect(read(view([answer(1, 100), answer(2, 200)])).context).toEqual({ tokens: 210, contextWindow: 1_000_000 });
  const live = { message: { usage: usage(300, 5) } };
  expect(read(view([answer(1, 100)], live)).context?.tokens).toBe(305);
});

test("after a compaction the size is unknown until the next request", () => {
  expect(read(view([answer(1, 100), { id: 2, kind: "pi.compaction" }])).context).toBeUndefined();
  expect(read(view([])).context).toBeUndefined();
});
