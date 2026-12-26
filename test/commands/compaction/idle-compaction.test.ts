import { expect, test } from "bun:test";
import type { CompactionOutcome } from "~/agent/compaction-outcome.ts";
import type { Conversation } from "~/agent/conversation.ts";
import { idleCompaction } from "~/commands/compaction/idle-compaction.ts";
import { manualClock } from "~test/support/manual-clock.ts";

const DONE: CompactionOutcome = { kind: "compacted", reason: "idle" };

function setUp() {
  const clock = manualClock();
  let draft = "";
  const summary = Promise.withResolvers<CompactionOutcome>();
  let asked = 0;
  const conversation = {
    idleDue: async () => clock.now() + 1000,
    compact: () => (asked++, summary.promise),
  } as unknown as Conversation;
  return {
    clock,
    next: idleCompaction({ conversation, clock, draft: () => draft }),
    types: (text: string) => void (draft += text),
    finishSummary: () => summary.resolve(DONE),
    asked: () => asked,
  };
}

test("it waits while the draft is being typed, and goes on once the typing pauses", async () => {
  const { clock, next, types, finishSummary, asked } = setUp();
  types("half");
  const outcome = next(new AbortController().signal);
  await clock.alarmSet();
  clock.pass(1000);
  await clock.alarmSet();
  types(" a thought");
  clock.pass(10_000);
  await clock.alarmSet();
  expect(asked()).toBe(0);
  clock.pass(10_000);
  finishSummary();
  expect(await outcome).toEqual(DONE);
  expect(asked()).toBe(1);
});

test("leaving the prompt cancels the wait, and no summary is asked for", async () => {
  const { clock, next, asked } = setUp();
  const left = new AbortController();
  const outcome = next(left.signal);
  await clock.alarmSet();
  left.abort(new Error("left"));
  await expect(outcome).rejects.toThrow("left");
  clock.pass(60_000);
  expect(asked()).toBe(0);
});

test("a summary that ends after the prompt was left is shown at the next prompt", async () => {
  const { clock, next, finishSummary, asked } = setUp();
  const left = new AbortController();
  const first = next(left.signal);
  await clock.alarmSet();
  clock.pass(1000);
  while (asked() === 0) await Bun.sleep(1);
  left.abort();
  finishSummary();
  await expect(first).rejects.toThrow();
  expect(await next(new AbortController().signal)).toEqual(DONE);
  expect(asked()).toBe(1);
});

test("a timer that rings early waits for the rest of the time", async () => {
  let now = 0;
  const alarms: (() => void)[] = [];
  const clock = {
    now: () => now,
    zone: () => undefined,
    after: (_milliseconds: number, ring: () => void) => (alarms.push(ring), { [Symbol.dispose]() {} }),
  };
  const conversation = {
    idleDue: async () => 1000,
    compact: async () => (now < 1000 ? { kind: "notDue" } : DONE),
  } as unknown as Conversation;
  const outcome = idleCompaction({ conversation, clock, draft: () => "" })(new AbortController().signal);
  while (alarms.length === 0) await Bun.sleep(1);
  now = 999;
  alarms[0]!();
  while (alarms.length === 1) await Bun.sleep(1);
  now = 1000;
  alarms[1]!();
  expect(await outcome).toEqual(DONE);
});
