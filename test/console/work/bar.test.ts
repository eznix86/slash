import { expect, test } from "bun:test";
import { barLine } from "~/console/work/bar.ts";

const drawn = (line: string | undefined) => line?.replace(/ {4,}/, " | ");

test("a bar with nothing to count is not there", () => {
  expect(barLine({}, 80)).toBeUndefined();
  expect(barLine({ agent: 0, command: 0, task: 0, waiting: 0 }, 80)).toBeUndefined();
});

test("a part that is zero is left out, and one and many are told apart", () => {
  expect(drawn(barLine({ agent: 2, command: 1, task: 3, waiting: 1 }, 80))).toBe(
    "  2 agents · 1 command · 3 tasks · 1 waits for you | ↓ open",
  );
  expect(drawn(barLine({ agent: 1, command: 0, task: 0 }, 80))).toBe("  1 agent | ↓ open");
  expect(drawn(barLine({ command: 2, task: 1, waiting: 0 }, 80))).toBe("  2 commands · 1 task | ↓ open");
  expect(drawn(barLine({ task: 2, waiting: 2 }, 80))).toBe("  2 tasks · 2 wait for you | ↓ open");
});

test("the schedules of the list are not counted in the bar", () => {
  expect(barLine({ schedule: 2 }, 80)).toBeUndefined();
});

test("a narrow terminal loses the way to open first, and then cuts the line", () => {
  const counts = { agent: 2, command: 1, task: 3, waiting: 1 };
  expect(barLine(counts, 80)).toContain("↓ open");
  expect(Bun.stringWidth(barLine(counts, 80)!)).toBe(79);
  expect(barLine(counts, 55)).toBe("  2 agents · 1 command · 3 tasks · 1 waits for you");
  expect(barLine(counts, 30)).toBe("  2 agents · 1 command · 3 ta…");
});

const ready = { kind: "ready", version: "0.1.1" } as const;

test("with nothing to count, a newer version stands alone on the right", () => {
  expect(barLine({}, 80, ready)!.trimStart()).toBe("v0.1.1 ready · next launch");
  expect(Bun.stringWidth(barLine({}, 80, ready)!)).toBe(79);
  expect(barLine({}, 80, { kind: "out", version: "0.1.1" })!.trimStart()).toBe("v0.1.1 is out · / update");
  expect(barLine({}, 20, ready)).toBeUndefined();
});

test("a newer version shares the bar while there is room, and goes first when there is not", () => {
  const counts = { agent: 1 };
  expect(drawn(barLine(counts, 80, ready))).toBe("  1 agent | v0.1.1 ready · next launch    ↓ open");
  expect(barLine(counts, 40, ready)).toBe(barLine(counts, 40));
});
