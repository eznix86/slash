import { expect, test } from "bun:test";
import { createActivity } from "~/console/components/activity.ts";
import { createNotice } from "~/console/components/notice.ts";
import { createStreamedAnswer } from "~/console/components/streamed-answer.ts";
import { createToolGroup } from "~/console/components/tool-group.ts";
import { createDetailsSwitch, createRecall } from "~/console/details.ts";
import { createPalette } from "~/console/rendering/palette.ts";
import { createScreen } from "~/console/rendering/screen.ts";
import { emulateScreen } from "~test/support/screen.ts";

const size = { columns: 40, rows: 8 };
const words = (name: string, count: number) => Array.from({ length: count }, (_, index) => `${name}${index}`);

function setUp({ shown = false } = {}) {
  const emulator = emulateScreen(size);
  const screen = createScreen({ write: emulator.write, size: () => size });
  const palette = createPalette({ NO_COLOR: "1" });
  const details = { shown: false };
  const recall = createRecall();
  const activity = createActivity({ repaint: () => screen.paint(), palette });
  const tools = createToolGroup(palette, { details });
  const streamed = createStreamedAnswer({
    screen,
    activity,
    afterFrame: () => {},
    onThought: recall.keepThought,
    onFinished: () => switcher.printHeld(),
    palette,
    details,
  });
  const switcher = createDetailsSwitch({
    state: details,
    screen,
    streamed,
    tools,
    recall,
    notice: createNotice(() => {}),
    palette,
    columns: () => size.columns,
    warn: () => {},
  });
  switcher.use(shown, async () => {});
  const seen = (expected: string[]) => {
    const shownWords = emulator.text().split(/\s+/);
    return expected.map((word) => shownWords.filter((other) => other === word).length);
  };
  const flow = async (text: string) => {
    streamed.append(text);
    await streamed.hasFlowedOut();
  };
  return { emulator, screen, streamed, switcher, seen, flow };
}

const once = (expected: string[]) => expected.map(() => 1);

test("thinking hidden under a tall answer is printed below it when the details are shown", async () => {
  const { streamed, switcher, seen, flow, emulator } = setUp();
  const answer = words("token", 60);
  streamed.think("pondering deeply");
  await flow(answer.join(" "));
  switcher.toggle();
  streamed.finish();
  expect(seen(answer)).toEqual(once(answer));
  expect(seen(["pondering", "deeply"])).toEqual([1, 1]);
  expect(emulator.text().indexOf("pondering")).toBeGreaterThan(emulator.text().indexOf("token59"));
});

test("thinking hidden above a warning in mid-answer is printed when the details are shown", async () => {
  const { screen, streamed, switcher, seen, flow } = setUp();
  streamed.think("pondering deeply");
  await flow("Short answer.");
  screen.print("note", "warned");
  switcher.toggle();
  expect(seen(["pondering", "deeply", "warned"])).toEqual([1, 1, 1]);
  streamed.finish();
  switcher.toggle();
  switcher.toggle();
  expect(seen(["pondering", "deeply", "Short"])).toEqual([1, 1, 1]);
});

test("thinking already in the scrollback is not printed again when the details are hidden and shown", async () => {
  const { streamed, switcher, seen } = setUp({ shown: true });
  const thought = words("idea", 100);
  streamed.think(thought.join(" "));
  streamed.showThought();
  switcher.toggle();
  streamed.finish();
  switcher.toggle();
  expect(seen(thought)).toEqual(once(thought));
});
