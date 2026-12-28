import { afterEach, beforeEach, expect, test } from "bun:test";
import { createActivity } from "~/console/components/activity.ts";
import { createStreamedAnswer } from "~/console/components/streamed-answer.ts";
import { createPalette } from "~/console/rendering/palette.ts";
import { createPages } from "~/console/work/pages.ts";
import type { Screen } from "~/console/rendering/screen.ts";
import { createProject } from "~test/support/project.ts";
import { startInTerminal } from "~test/support/terminal.ts";

const palette = createPalette({ NO_COLOR: "1" });

let project: Awaited<ReturnType<typeof createProject>>;

beforeEach(async () => void (project = await createProject()));
afterEach(() => project.remove());

test("with motion off, the activity line keeps its sign and is drawn once a second", async () => {
  const lines: string[] = [];
  const activity = createActivity({
    palette,
    isStill: () => true,
    repaint: () => void lines.push(activity.line(80)!),
  });
  activity.startRun();
  activity.show({ word: "Thinking" });
  await Bun.sleep(2300);
  activity.hide();

  expect(lines).toEqual(["• Thinking (0s)", "• Thinking (1s)", "• Thinking (2s)"]);
});

test.each([true, false])("a long chunk of text comes whole only with motion off: %p", (isStill) => {
  let drawn = "";
  let block: Parameters<Screen["open"]>[0] | undefined;
  const streamed = createStreamedAnswer({
    palette,
    write: () => {},
    afterFrame: () => {},
    activity: createActivity({ repaint() {}, palette }),
    screen: {
      open: (next: typeof block) => void (block = next),
      paint: () =>
        void (drawn = block!
          .rows(80)
          .map((row) => row.text)
          .join(" ")),
      commit() {},
      shows: () => false,
    } as unknown as Screen,
    isStill: () => isStill,
  });
  streamed.append(`${"word ".repeat(400)}theEnd`);

  expect(drawn.includes("theEnd")).toBe(isStill);
  streamed.finish();
});

test.each([true, false])("in a work view, text comes whole only with motion off: %p", (isStill) => {
  const size = () => ({ columns: 80, rows: 40 });
  const pages = createPages({ palette, size, isStill: () => isStill });
  const view = pages.run({ details: { shown: false }, size, repaint() {}, move() {} });
  view.surface.answer(`${"word ".repeat(400)}theEnd`);

  expect(view.rows().join(" ").includes("theEnd")).toBe(isStill);
  view.close();
});

async function quit(run: ReturnType<typeof startInTerminal>) {
  run.child.kill("SIGKILL");
  await run.child.exited;
}

test("/ settings motion off is kept, and the list shows it", async () => {
  const set = await project.run("report", ["settings", "motion", "off"]);
  expect(set.stderr).toContain("motion: off");

  const run = startInTerminal(project, ["settings"]);
  await run.shows("Motion");

  expect(run.screen()).toMatch(/Motion +off/);
  await quit(run);
});

test("with motion off, a run shows a still activity line", async () => {
  await project.save({ motion: false });
  const run = startInTerminal(project, ["hello"], { FAUX_SCRIPT: "hang" });
  await run.shows("(2s)");
  const lines = run.screen().match(/.?.?Thinking \(\d+s\)/g)!;

  expect(lines.length).toBeGreaterThan(1);
  expect(lines.filter((line) => !line.startsWith("• "))).toEqual([]);
  await quit(run);
});

test("motion turned off in a chat counts at once", async () => {
  const run = startInTerminal(project, ["-i"], { FAUX_SCRIPT: "hang" });
  await run.shows("alpha/small");
  run.type("/settings motion off\r");
  await run.shows("Counts now: Motion");
  run.type("hello\r");
  await run.shows("(2s)");
  const lines = run.screen().match(/.?.?Thinking \(\d+s\)/g)!;

  expect(lines.filter((line) => !line.startsWith("• "))).toEqual([]);
  await quit(run);
});
