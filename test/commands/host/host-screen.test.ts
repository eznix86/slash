import { expect, test } from "bun:test";
import { createHostScreen } from "~/commands/host/host-screen.ts";
import type { ScreenUpdate } from "~/tasks/protocol.ts";

const opening = {
  kind: "opened",
  model: { provider: "alpha", modelId: "small" },
  thinking: { levels: [] },
  firstLine: "/ in here",
} as const;

test("a screen gets the last warnings when it opens, and later ones as they come", async () => {
  let left = 0;
  const screen = createHostScreen(() => void left++);
  for (let number = 1; number <= 7; number++) screen.warn(`early ${number}`);
  const sent: ScreenUpdate[] = [];
  const closed = Promise.withResolvers<void>();
  const released = screen.take({ closed: closed.promise }, async (update) => void sent.push(update), opening);
  screen.warn("late");
  closed.resolve();
  await released;
  screen.warn("after");

  expect(sent).toEqual([
    { ...opening, warnings: ["early 3", "early 4", "early 5", "early 6", "early 7"] },
    { kind: "warning", text: "late" },
  ]);
  expect([screen.isTaken(), left]).toEqual([false, 1]);
});
