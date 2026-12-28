import { afterAll, beforeAll, expect, jest, test } from "bun:test";
import { createLiveStatus } from "~/console/live-status.ts";
import { createQuestionPanel, type Answer } from "~/console/question-panel.ts";
import { createPalette } from "~/console/rendering/palette.ts";
import { createScreen } from "~/console/rendering/screen.ts";
import type { Question } from "~/support/question.ts";
import { emulateScreen } from "~test/support/screen.ts";

beforeAll(() => void jest.useFakeTimers());
afterAll(() => void jest.useRealTimers());

const palette = createPalette({ NO_COLOR: "1" });

const approval: Question = {
  id: 1,
  kind: "approval",
  verb: "Run",
  machine: "web2",
  production: true,
  reason: "It pushes to a remote.\nIt stops programs that this conversation did not start.",
  subject: `git push origin main --force-with-lease && systemctl restart ${"website".repeat(8)}`,
  covers: `git push in ~/${"a-long-folder/".repeat(6)}`,
};

type Window = { columns: number; rows: number; isBusy: boolean; question?: Question };

function opened({ columns, rows, isBusy, question = approval }: Window) {
  const emulator = emulateScreen({ columns, rows });
  const answers: Answer[] = [];
  const questionPanel = createQuestionPanel({
    palette,
    repaint: () => {},
    isTyping: () => false,
    windowRows: () => rows,
  });
  const bar = () => (isBusy ? "  1 task" : undefined);
  const live = createLiveStatus({
    palette,
    steering: { isShown: () => false, isDrafting: () => false, hint: () => undefined } as never,
    questionPanel,
    repaint: () => {},
    rows: () => rows,
    detailsHint: () => undefined,
    thinkingAside: () => undefined,
    stopHint: () => undefined,
    bar,
  });
  const screen = createScreen({
    write: (frame) => emulator.write(frame),
    size: () => ({ columns, rows }),
    status: (width, state) => live.lines(width, state),
    keepsStatus: () => true,
  });
  questionPanel.show([question], async (_, answer) => void answers.push(answer));
  jest.advanceTimersByTime(1000);
  screen.print("note", "before");
  screen.paint();
  const visible = () => emulator.text().split("\n").slice(-rows).join("\n");
  const press = (text: string) => {
    jest.advanceTimersByTime(1000);
    questionPanel.press({ name: "text", text });
    screen.paint();
  };
  return { questionPanel, answers, visible, press, screen };
}

const sizes = [5, 6, 7, 8, 9, 10, 11, 12].flatMap((rows) =>
  [80, 30].flatMap((columns) => [false, true].map((isBusy) => ({ rows, columns, isBusy }))),
);

test.each(sizes)("a yes counts only with title, command and keys in view: %j", (size) => {
  const { answers, visible, press } = opened(size);
  const shown = visible();
  const flat = shown.replaceAll(/\s+/g, " ");
  const isWhole =
    flat.includes("⚠ Run this on web2? production") && shown.includes("  git push") && flat.includes("y once · a in");
  press("y");
  if (isWhole) return expect(answers).toEqual([{ kind: "once" }]);
  expect(answers).toEqual([]);
  expect(flat).toContain("n no");
});

test.each([80, 30])("at %i columns a window too short for the question says so, and n still works", (columns) => {
  const { answers, visible, press, questionPanel } = opened({ columns, rows: 5, isBusy: true });
  expect(visible()).toContain("taller");
  for (const key of ["y", "a", "g"]) press(key);
  expect(answers).toEqual([]);
  press("n");
  expect(questionPanel.isWriting()).toBe(true);
  questionPanel.press({ name: "enter" });
  expect(answers).toEqual([{ kind: "refused" }]);
});

test.each([
  [80, 10],
  [30, 12],
])("at %i columns ctrl+o prints every part that is cut, so shown above is true", (columns, rows) => {
  const { visible, questionPanel, screen } = opened({ columns, rows, isBusy: false });
  expect(questionPanel.expand()).toBe(true);
  screen.paint();
  const printed = questionPanel.tooTall()!.replaceAll("\n", "");
  expect(visible()).toContain("shown above");
  expect(printed).toContain("website".repeat(8));
  expect(printed).toContain("It stops programs that this conversation did not start.");
  expect(printed).toContain("a allows: git push in ~/");
});

test("an opened rule does not take the whole window", () => {
  const question: Question = { ...approval, covers: "x".repeat(4000) } as Question;
  const { questionPanel } = opened({ columns: 80, rows: 40, isBusy: false, question });
  questionPanel.expand();
  expect(questionPanel.rows(80, 37).length).toBeLessThan(20);
  expect(questionPanel.tooTall()).toContain("x".repeat(4000));
});

test.each([80, 30])("at %i columns no row of a cut question is wider than the window", (columns) => {
  for (const rows of [5, 8, 12, 24]) {
    const { questionPanel } = opened({ columns, rows, isBusy: false });
    for (const row of questionPanel.rows(columns, rows - 3)) {
      expect(Bun.stringWidth(Bun.stripANSI(row.text))).toBeLessThanOrEqual(columns);
    }
  }
});

test.each([
  ["\u202e", "<U+202E>"],
  ["\u200b", "<U+200B>"],
])("the hidden character %j is written out in all that an approval shows", (hidden, written) => {
  const marked = (text: string) => `${text}${hidden}end`;
  const question: Question = {
    id: 1,
    kind: "approval",
    verb: "Run",
    machine: marked("box"),
    host: marked("host"),
    terminal: marked("term"),
    folder: marked("dir"),
    by: marked("who"),
    reason: marked("It reads"),
    subject: marked("echo"),
    covers: marked("rule"),
  };
  const { questionPanel, visible } = opened({ columns: 80, rows: 30, isBusy: false, question });
  for (const text of ["box", "host", "term", "dir", "who", "It reads", "echo", "rule"]) {
    expect(visible()).toContain(`${text}${written}end`);
  }
  expect(visible()).not.toContain(hidden);
  expect(questionPanel.tooTall()).toBeUndefined();
});
