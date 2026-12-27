import { expect, test } from "bun:test";
import { createPalette } from "~/console/rendering/palette.ts";
import { detailsPage } from "~/console/work/details-page.ts";
import { createJournal } from "~/console/work/journal.ts";

const size = { columns: 60, rows: 30 };

function opened(kept: number, window = size) {
  const journal = createJournal(kept);
  const palette = createPalette({ NO_COLOR: "1" });
  const page = detailsPage({ palette, journal, activity: () => undefined, isWorking: () => false });
  const live = () => {
    const open = page.open({ repaint() {}, move() {}, size: () => window, details: { shown: false } });
    return {
      text: () => page.lines(window).join("\n"),
      press: page.press,
      [Symbol.dispose]: () => open[Symbol.dispose](),
    };
  };
  const show = () => {
    using shown = live();
    return shown.text();
  };
  return { journal, show, live };
}

const bash = (id: string, state: "running" | "done", output?: string) => ({
  id,
  name: "bash",
  args: { command: id },
  output: output === undefined ? undefined : { text: output, droppedLines: 0 },
  state,
});

test("a note while a command runs leaves one row for it, which ends", () => {
  const { journal, live } = opened(1000);
  using page = live();
  journal.tool(bash("sleep 30", "running"));
  journal.say("note", "a note");
  journal.tool(bash("sleep 30", "done"));
  expect(page.text()).not.toContain("Running");
  expect(page.text().split("Ran sleep 30")).toHaveLength(2);
});

test("a command that ended beside a running one keeps its whole output, however small the window", () => {
  const { journal, live } = opened(10_000, { columns: 60, rows: 12 });
  using page = live();
  const lines = Array.from({ length: 30 }, (_, at) => `line-${at}`).join("\n");
  journal.tool(bash("first", "running"));
  journal.tool(bash("second", "running"));
  journal.tool(bash("first", "done", lines));
  page.text();
  page.press({ name: "text", text: "g" });
  expect(page.text()).toContain("│ line-0\n");
});

test("past the kept size the oldest are dropped and the page says so", () => {
  const { journal, show } = opened(20);
  journal.say("print", "the oldest line");
  journal.say("print", "the newest line");
  expect(show()).toContain("Earlier lines are not kept");
  expect(show()).not.toContain("the oldest line");
  expect(show()).toContain("the newest line");
});

test("an answer that is half way is on the page as far as it came", () => {
  const { journal, show } = opened(1000);
  journal.chunk("thinking", "I look");
  journal.chunk("answer", "Half an ");
  journal.chunk("answer", "answer");
  expect(show()).toContain("I look\n\nHalf an answer");
});
