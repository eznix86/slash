import { expect, test } from "bun:test";
import type { Stopped } from "~/agent/conversation.ts";
import { AGAIN_MS, createStopPress, stoppedLine } from "~/commands/run/stop-press.ts";
import type { Closed, StopKey } from "~/console/question-panel.ts";
import { manualClock } from "~test/support/manual-clock.ts";

const ONE = { commands: 1, subagents: 0, settling: 0 };

function screen({ front = ONE as Stopped, standingBy = false, isWriting = false } = {}) {
  const clock = manualClock();
  const seen = { stops: 0, asked: 0, lines: [] as string[], ignores: () => false };
  const shown: { question: Closed; front: Stopped } = { question: "none", front };
  const presses = createStopPress({
    conversation: {
      stopFront: async () => {
        seen.asked++;
        return shown.front;
      },
    },
    terminal: {
      closeQuestion: () => shown.question,
      isStandingBy: () => standingBy,
      isWriting: () => isWriting,
      note: (line) => void seen.lines.push(line),
      ignoreStops: (spent) => void (seen.ignores = spent),
    },
    clock,
    stop: () => void seen.stops++,
  });
  async function press(key: StopKey = "cancel") {
    presses.press(key);
    await Bun.sleep(0);
  }
  return { presses, press, seen, shown, clock };
}

const NOTHING = { commands: 0, subagents: 0, settling: 0 };

test("a second press within three seconds stops the answer, also when something new runs", async () => {
  const { press, seen, clock } = screen();
  await press();
  expect(seen.stops).toBe(0);
  clock.pass(AGAIN_MS - 500);
  await press();
  expect(seen).toMatchObject({ stops: 1, asked: 1 });
});

test("after three seconds a press is a first press again", async () => {
  const { press, seen, clock } = screen();
  await press();
  clock.pass(AGAIN_MS + 1);
  await press();
  expect(seen).toMatchObject({ stops: 0, asked: 2 });
});

test("with nothing in front the first press stops the answer, Esc too", async () => {
  for (const key of ["cancel", "escape"] as const) {
    const { press, seen } = screen({ front: NOTHING });
    await press(key);
    expect(seen.stops).toBe(1);
    expect(seen.lines).toEqual([]);
  }
});

test("while the run stands by, Esc does nothing and Ctrl+C stops", async () => {
  const { press, seen } = screen({ front: NOTHING, standingBy: true });
  await press("escape");
  expect(seen.stops).toBe(0);
  await press("cancel");
  expect(seen.stops).toBe(1);
});

test("while the run stands by, Esc stops nothing within the three seconds either", async () => {
  const { press, seen, shown } = screen({ standingBy: true });
  shown.question = "closed";
  await press("escape");
  shown.question = "none";
  await press("escape");
  expect(seen).toMatchObject({ stops: 0, asked: 0 });
  await press("cancel");
  expect(seen.stops).toBe(1);
});

test("Esc steps back out of a question field also within the three seconds", async () => {
  const { press, seen, shown } = screen({ isWriting: true });
  shown.question = "closed";
  await press("cancel");
  shown.question = "stepped";
  await press("escape");
  expect(seen).toMatchObject({ stops: 0, asked: 0 });
});

test("after a press that found a call ending or moving, a second press stops the answer", async () => {
  const { presses, press, seen } = screen({ front: { ...NOTHING, settling: 1 } });
  await press();
  expect(seen.stops).toBe(0);
  expect(seen.lines).toEqual(["Nothing was stopped · again stops the answer"]);
  presses[Symbol.dispose]();
  expect(seen.ignores()).toBe(true);
  await press();
  expect(seen).toMatchObject({ stops: 1, asked: 1 });
});

test("a press that closed a question counts as the first press", async () => {
  const { press, seen, shown } = screen();
  shown.question = "closed";
  await press("escape");
  expect(seen).toMatchObject({ stops: 0, asked: 0 });
  shown.question = "none";
  await press();
  expect(seen.stops).toBe(1);
});

test("a step back in a question field does not count", async () => {
  const { press, seen, shown } = screen();
  shown.question = "stepped";
  await press("escape");
  shown.question = "none";
  await press();
  expect(seen).toMatchObject({ stops: 0, asked: 1 });
});

test("after a press that stopped something, the prompt ignores presses for the rest of the three seconds", async () => {
  const { presses, press, seen, clock } = screen();
  await press();
  presses[Symbol.dispose]();
  expect(seen.ignores()).toBe(true);
  clock.pass(AGAIN_MS + 1);
  expect(seen.ignores()).toBe(false);
});

test("after a press that stopped the answer, the prompt ignores nothing", async () => {
  const { presses, press, seen } = screen({ front: NOTHING });
  await press();
  presses[Symbol.dispose]();
  expect(seen.ignores()).toBe(false);
});

test("after the second press stopped the answer, the prompt ignores nothing", async () => {
  const { presses, press, seen } = screen();
  await press();
  await press();
  presses[Symbol.dispose]();
  expect(seen.ignores()).toBe(false);
});

test("the line counts what was stopped", () => {
  expect(stoppedLine({ commands: 1, subagents: 2, settling: 0 })).toBe(
    "Stopped 1 command and 2 subagents · again stops the answer",
  );
  expect(stoppedLine({ commands: 0, subagents: 1, settling: 0 })).toBe("Stopped 1 subagent · again stops the answer");
});
