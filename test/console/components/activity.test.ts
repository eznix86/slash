import { expect, test } from "bun:test";
import { createSurface } from "~test/support/surface.ts";

function setUp({ columns = 60 } = {}) {
  const { emulator, frames, texts, screen, activity, message } = createSurface({ columns, rows: 5 });
  const erase = () => {
    activity.hide();
    screen.paint();
  };
  const lines = () => texts.map((text) => text.split("\n").at(-1)!).filter(Boolean);
  return { screen: emulator, painted: screen, activity, frames, lines, erase, message };
}

const LINE = /^[• ] (Thinking|Working) \(\d+s\)( · ↑\S+ ↓\S+)?$/;

test("the line waits for a quiet moment, then only its bullet, seconds, numbers and word change", async () => {
  const { activity, frames, lines, screen, erase } = setUp();
  activity.startRun();
  activity.show({ word: "Thinking" });
  await Bun.sleep(100);
  expect(frames).toEqual([]);
  await Bun.sleep(1000);
  activity.show({ word: "Thinking" });
  activity.show({ word: "Working", tokens: { input: 1234, output: 340 } });

  const seen = lines();
  expect(seen.length).toBeGreaterThan(3);
  for (const line of seen) expect(line).toMatch(LINE);
  expect(seen.at(-1)).toContain("Working (1s) · ↑1.2k ↓340");
  expect(new Set(seen.map((line) => line[0]))).toEqual(new Set(["•", " "]));
  expect(new Set(seen).size).toBe(seen.length);
  for (const frame of frames) expect(frame.split("\x1b[?2026h")).toHaveLength(2);
  erase();
  expect(screen.text()).toBe("");
}, 10_000);

test("a long word is cut to the window", async () => {
  const { activity, lines, erase } = setUp({ columns: 30 });
  activity.show({ word: "Retrying after a very long wait indeed", tokens: { input: 10, output: 2 } });
  await Bun.sleep(200);
  const [line] = lines();
  erase();
  expect(Bun.stringWidth(line!)).toBeLessThan(30);
  expect(line).toMatch(/^• Retrying.*… \(\d+s\)$/);
});

test("below a message it is one empty line down, and leaves the message as it was", async () => {
  const { screen, painted, activity, message, erase } = setUp();
  message.append("half an answer");
  message.complete();
  painted.open(message.block);
  painted.paint();
  activity.show({ word: "Thinking" });
  await Bun.sleep(200);
  expect(screen.text()).toStartWith("half an answer\n\n• Thinking (");
  erase();
  expect(screen.text()).toBe("half an answer");
});

test.each([
  [80, "• Working (0s) · 291K/1M · ↑1.9M ↓22.9k"],
  [38, "• Working (0s) · 291K/1M"],
  [20, "• Working (0s)"],
])("in %i columns the size stands before the arrows, which go first", async (columns, shown) => {
  const { activity, lines, erase } = setUp({ columns });
  activity.show({
    word: "Working",
    context: { tokens: 291_000, contextWindow: 1_000_000 },
    tokens: { input: 1_900_000, output: 22_900 },
  });
  await Bun.sleep(200);
  const [line] = lines();
  erase();
  expect(line!.slice(1)).toBe(shown.slice(1));
});
