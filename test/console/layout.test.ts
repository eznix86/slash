import { afterAll, beforeAll, expect, jest, test } from "bun:test";
import { EventEmitter } from "node:events";
import { createLiveStatus } from "~/console/live-status.ts";
import { deletableListPrompt } from "~/console/prompts/deletable-list.ts";
import { emptyInput } from "~/console/prompts/input.ts";
import type { Keyboard } from "~/console/prompts/keyboard.ts";
import { memoryPrompt } from "~/console/prompts/memory-prompt.ts";
import { createList, type Option, renderList } from "~/console/prompts/list.ts";
import { messagePrompt } from "~/console/prompts/message.ts";
import { settingsPrompt } from "~/console/prompts/settings-list.ts";
import { taskListPrompt, type TaskRow } from "~/console/prompts/task-list.ts";
import { todoPrompt } from "~/console/prompts/todo-prompt.ts";
import { createQuestionPanel } from "~/console/question-panel.ts";
import { keyLines, keyRoom } from "~/console/rendering/key-rows.ts";
import { createPalette } from "~/console/rendering/palette.ts";
import { renderMarkdown } from "~/console/rendering/markdown.ts";
import { answerRows, blockRows, joinRows, partRows, toRows } from "~/console/rendering/rows.ts";
import { createScreen } from "~/console/rendering/screen.ts";
import { undoPrompt } from "~/console/prompts/undo-prompt.ts";
import { createOverlay } from "~/console/work/overlay.ts";
import { promptPage } from "~/console/work/prompt-page.ts";
import type { Question } from "~/support/question.ts";
import { emulateScreen } from "~test/support/screen.ts";
import { createSurface } from "~test/support/surface.ts";

const palette = createPalette({ NO_COLOR: "1" });
const plain = (lines: string[]) => lines.map((line) => Bun.stripANSI(line));
const texts = (rows: { text: string }[]) => rows.map((row) => Bun.stripANSI(row.text).trimEnd());
const asked = (question: Question, rows: number, columns: number, height: number) =>
  texts(panel(question, rows).rows(columns, height));

beforeAll(() => void jest.useFakeTimers());
afterAll(() => void jest.useRealTimers());

function panel(question: Question, rows: number) {
  const questionPanel = createQuestionPanel({
    palette,
    repaint: () => {},
    isTyping: () => false,
    windowRows: () => rows,
  });
  questionPanel.show([question], async () => {});
  jest.advanceTimersByTime(1000);
  return questionPanel;
}

const approval: Question = {
  id: 1,
  kind: "approval",
  verb: "Run",
  reason: "pushes to a remote and stops programs that this conversation did not start",
  subject: "git push origin main --force-with-lease --no-verify --set-upstream",
};

const choice: Question = {
  id: 2,
  kind: "choice",
  question: "Which one?",
  choices: [{ label: "first", explanation: "" }],
  several: false,
};

test.each([80, 30])("at %i columns a question has a blank line before its key row and none at the end", (columns) => {
  for (const question of [approval, choice]) {
    const lines = asked(question, 24, columns, 20);
    const keys = lines.findIndex((line) => /^(y once|↑↓ select)/.test(line));
    expect(lines[keys - 1]).toBe("");
    expect(lines.at(-1)).not.toBe("");
  }
});

test.each([80, 30])("at %i columns and 12 rows a question has no blank lines", (columns) => {
  for (const question of [approval, choice]) {
    expect(asked(question, 12, columns, 9)).not.toContain("");
  }
});

test.each([
  [24, true],
  [12, false],
])("in %i rows the live area sets a question apart from the activity line: %p", (rows, isApart) => {
  const questionPanel = panel(approval, rows);
  const live = createLiveStatus({
    palette,
    steering: { isShown: () => false, isDrafting: () => false, hint: () => undefined } as never,
    questionPanel,
    repaint: () => {},
    rows: () => rows,
    detailsHint: () => undefined,
    thinkingAside: () => undefined,
    stopHint: () => undefined,
    bar: () => undefined,
  });
  live.activity.show({ word: "Working" });
  jest.advanceTimersByTime(1000);
  const lines = texts(live.lines(80, { isQuiet: false })!);
  live.activity.hide();
  const head = lines.findIndex((line) => line.startsWith("⚠ "));
  expect(lines[head - 1] === "").toBe(isApart);
  expect(live.inputHeight(80)).toBe(lines.length - 1);
});

const options: Option[] = Array.from({ length: 30 }, (_, at) => ({ value: `v${at}`, label: `option ${at}` }));
const source = <Row>(rows: Row[]) => ({
  title: "Todos",
  items: () => rows,
  rows: () => rows,
  problem: () => undefined,
  change() {},
  toggle() {},
  confirm() {},
  empty: "none",
});
const todos = [{ id: 1, text: "one", state: "open" as const, by: "user" as const, added: 0, changed: 0 }];
const settings = Array.from({ length: 15 }, (_, at) => ({
  kind: "switch" as const,
  name: `s${at}`,
  text: `Setting ${at}`,
  value: "off",
  note: "what this setting changes",
}));
const tasks: TaskRow[] = [{ target: { kind: "task", id: 1 }, title: "one", status: "running 3s", state: "open" }];

const lists = {
  list: (columns: number, rows: number) => renderList("Choose", options, createList(options), columns, palette, rows),
  todos: (columns: number, rows: number) => todoPrompt(source(todos), palette, () => rows).lines(columns),
  settings: (columns: number, rows: number) =>
    settingsPrompt(source(settings), "s0", palette, () => rows).lines(columns),
  tasks: (columns: number, rows: number) => taskListPrompt(source(tasks), palette, () => rows).lines(columns),
};

test.each(Object.entries(lists))("%s has a blank line under its title and above its keys", (_, lines) => {
  for (const columns of [80, 30]) {
    const shown = plain(lines(columns, 24));
    const keys = shown.findIndex((line) => line.startsWith("↑↓") || line.startsWith("space"));
    expect([shown[1], shown[keys - 1]]).toEqual(["", ""]);
  }
});

test.each(Object.entries(lists))("%s fits a window of 12 and of 16 rows", (_, lines) => {
  for (const columns of [80, 30]) {
    expect(plain(lines(columns, 12))).not.toContain("");
    expect(lines(columns, 12).length).toBeLessThanOrEqual(12);
    expect(lines(columns, 16).length).toBeLessThanOrEqual(16);
  }
});

test.each([
  [24, ["", "", "› two"]],
  [12, ["", "› two"]],
])("in %i rows a later message of yours stands apart", (rows, expected) => {
  const { screen, emulator } = createSurface({ columns: 30, rows });
  screen.print("prompt", "› one");
  screen.print("note", "answer");
  screen.print("prompt", "› two");
  expect(emulator.text().split("\n").slice(3)).toEqual(expected);
});

test("the field for a later message stands apart already while it is typed", () => {
  const lines = (follows: boolean) => messagePrompt(palette, () => 24, { follows }).lines(30);
  expect(lines(true)).toEqual(["", ...lines(false)]);
});

test.each([
  [24, ["● index.html changed", "", "1s · small"]],
  [12, ["● index.html changed", "1s · small"]],
])("in %i rows the changed files stand apart from the end line", (rows, expected) => {
  const { screen, emulator } = createSurface({ columns: 30, rows });
  screen.print("changes", "● index.html changed");
  screen.print("measurements", "1s · small");
  expect(emulator.text().split("\n")).toEqual(expected);
});

test.each([
  [80, ["1.4s · 44 MB · 22% CPU · small · 5K/128K · $0.02"]],
  [30, ["1.4s · 44 MB · 22% CPU · small", "5K/128K · $0.02"]],
])("at %i columns the end line breaks between its parts", (columns, expected) => {
  expect(texts(partRows("1.4s · 44 MB · 22% CPU · small · 5K/128K · $0.02", columns))).toEqual(expected);
});

const sentence = "the server of this website listens on the port that the settings file names";

test.each(["✗ ", "⚠ ", "› ", "● ", "  "])("after %j a wrapped line goes on under its text, between words", (mark) => {
  for (const columns of [80, 30]) {
    const rows = texts(toRows(`${mark}${sentence} ${sentence}`, columns));
    expect(rows.every((row) => row.length <= columns)).toBe(true);
    expect(rows.slice(1).every((row) => /^ {2}\S/.test(row))).toBe(true);
    expect(rows.map((row) => row.slice(2)).join(" ")).toBe(`${sentence} ${sentence}`);
  }
});

test("a word longer than the window breaks, and copies whole", () => {
  const address = `https://example.com/${"a".repeat(60)}`;
  const rows = toRows(`Open ${address} now`, 30);
  expect(joinRows(rows)).toBe(`Open ${address} now`);
  expect(rows.every((row) => Bun.stringWidth(row.text) <= 30)).toBe(true);
});

const running = (subject: string): Question => ({ ...approval, reason: "pushes", subject });
const commandOf = (subject: string, columns: number) => {
  const rows = panel(running(subject), 24).rows(columns, 20).slice(2);
  return rows.slice(
    0,
    rows.findIndex((row) => row.text === ""),
  );
};

test.each([80, 30])("at %i columns a wrapped command looks unlike a second line, and copies whole", (columns) => {
  const [first, second] = ["x".repeat(columns - 2), "yyyy"];
  expect(texts(commandOf(`${first}\n${second}`, columns))).toEqual([`  ${first}`, "  yyyy"]);
  const long = commandOf(`${first}${second}`, columns);
  expect(texts(long)).toEqual([`  ${first}`, "yyyy"]);
  expect(joinRows(long.map((row) => ({ ...row, text: Bun.stripANSI(row.text) })))).toBe(`  ${first}${second}`);
});

test("a command that breaks between two spaces keeps both", () => {
  const command = 'rm -rf "/data/my  dir"';
  const rows = commandOf(command, 19);
  expect(rows.map((row) => Bun.stripANSI(row.text))).toEqual(['  rm -rf "/data/my ', ' dir"']);
  expect(rows[1]!.continued).toBe(true);
});

test("an opened command says it is shown above only when it was printed above", () => {
  const subject = Array.from({ length: 16 }, (_, at) => `echo step ${at}`).join("\n");
  const questionPanel = panel({ ...approval, subject, reason: `${sentence}, ${sentence}` }, 24);
  const live = createLiveStatus({
    palette,
    steering: { isShown: () => false, isDrafting: () => false, hint: () => undefined } as never,
    questionPanel,
    repaint: () => {},
    rows: () => 24,
    detailsHint: () => undefined,
    thinkingAside: () => undefined,
    stopHint: () => undefined,
    bar: () => "  1 task",
  });
  const shown = () => texts(live.lines(80, { isQuiet: false })!).join("\n");
  shown();
  questionPanel.expand();
  const opened = shown();
  expect(opened).toContain("shown above");
  expect(questionPanel.tooTall()).toContain("  echo step 15");
});

test("code in an answer is cut where the window ends, and prose between words", () => {
  const code = 'rm -rf "/data/my  dir"';
  const answer = renderMarkdown(`# one two three four five\n\n\`\`\`sh\n${code}\n\`\`\``, { columns: 19, palette });
  const rows = texts(answerRows(answer, 19));
  expect(rows).toContain("one two three four");
  expect(rows).toContain('| rm -rf "/data/my');
  expect(rows).toContain(' dir"');
});

type Lines = (columns: number) => string[];

function closed(rows: number, prompt: (rows: number, around: () => number) => Lines, columns: number) {
  const emulator = emulateScreen({ columns, rows });
  let isOpen = true;
  const screen = createScreen({
    write: (frame) => emulator.write(frame),
    size: () => ({ columns, rows }),
    status: () => "  1 task",
    keepsStatus: () => true,
  });
  screen.print("note", "before");
  const lines = prompt(rows, () => screen.rowsAbove() + 2);
  screen.open({
    kind: "prompt",
    rows: (width) => (isOpen ? blockRows(lines(width), width) : []),
    canMoveDown: () => true,
    freeze() {},
  });
  screen.paint();
  isOpen = false;
  screen.commit();
  return emulator.text();
}

const many = Array.from({ length: 30 }, (_, at) => at + 1);
const full = {
  list: (rows: number, around: () => number) => (columns: number) =>
    renderList("Title", options, createList(options), columns, palette, rows, { note: "a note", around: around() }),
  "list with a line under its title": (rows: number, around: () => number) => (columns: number) => {
    const about = "It says which commands you must approve";
    const long = many.map((id) => ({ value: `${id}`, label: `model ${id}` }));
    return renderList("Title", long, createList(long), columns, palette, rows, { about, around: around() });
  },
  "a filtered list with a detail line": (rows: number, around: () => number) => (columns: number) => {
    const alike = options.map((one, at) => ({ ...one, label: "same name", hint: `Provider · a-long-model-id-${at}` }));
    const typed = { filter: { ...emptyInput, before: "same" }, selected: 7 };
    return renderList("Title", alike, typed, columns, palette, rows, { about: "what it does", around: around() });
  },
  "grouped settings": (rows: number, around: () => number) =>
    settingsPrompt(
      source(
        settings.map((row, at) => ({ ...row, group: `Group ${Math.floor(at / 4)}`, value: "a long value of it" })),
      ),
      "s9",
      palette,
      () => rows,
      around,
    ).lines,
  todos: (rows: number, around: () => number) =>
    todoPrompt(source(many.map((id) => ({ ...todos[0]!, id }))), palette, () => rows, around).lines,
  memory: (rows: number, around: () => number) =>
    memoryPrompt(
      {
        ...source([]),
        title: "Title",
        notes: () => many.map((id) => ({ text: `note ${id}`, date: "", from: 0, to: 0 })),
      },
      palette,
      () => rows,
      around,
    ).lines,
  settings: (rows: number, around: () => number) =>
    settingsPrompt({ ...source(settings), title: "Title" }, "s0", palette, () => rows, around).lines,
  tasks: (rows: number, around: () => number) =>
    taskListPrompt(
      {
        ...source(many.map((id) => ({ ...tasks[0]!, target: { kind: "task" as const, id } }))),
        title: "Title",
        problem: () => "a problem",
        footnote: () => "more ended",
      },
      palette,
      () => rows,
      around,
    ).lines,
  undo: (rows: number, around: () => number) =>
    undoPrompt(
      {
        start: "undo",
        empty: "",
        undo: {
          title: "Title",
          rows: many.map((id) => ({ kind: "ready", what: "changed", path: `${id}.ts`, detail: "" })),
          notes: ["a note", "another"],
          passes: false,
          hasOlder: false,
        },
      },
      palette,
      () => rows,
      around,
    ).lines,
};

test.each(Object.entries(full))("%s leaves nothing behind above a work bar", (_, prompt) => {
  for (const rows of [16, 17, 24]) {
    for (const columns of [80, 30]) {
      expect(closed(rows, prompt, columns)).toBe("before\n\n  1 task");
    }
  }
});

test.each([80, 30])("at %i columns news stands above the whole key block", (columns) => {
  const frames: string[] = [];
  const unheld = { [Symbol.dispose]() {} };
  const overlay = createOverlay({
    keyboard: { hold: () => unheld, capture: () => unheld } as unknown as Keyboard,
    palette,
    write: (frame) => void frames.push(frame),
    size: () => ({ columns, rows: 24 }),
    resizes: new EventEmitter() as NodeJS.WriteStream,
    leaveMain: () => unheld,
    news: () => "1 question for you",
    left: () => {},
  });
  overlay.open(
    promptPage(
      taskListPrompt(source(tasks), palette, () => 24),
      () => undefined,
    ),
  );
  const shown = Bun.stripANSI(frames.join("")).split(/\r?\n/);
  overlay.close();
  const news = shown.findIndex((line) => line.includes("1 question for you"));
  expect(shown[news + 1]).toStartWith("↑↓ select");
});

test.each([
  [undefined, "press x again to delete"],
  ["open now", "open now"],
])("a row that asks at 30 columns leaves its tag out: %p", (cannotDelete, says) => {
  const row = {
    value: "a",
    label: "the staging machine",
    hint: "just now",
    keepsHint: true,
    tag: "current",
    cannotDelete,
  };
  const remove = () => ({ options: [], note: "" });
  const prompt = deletableListPrompt({ title: "Choose", options: [row], rows: () => 24, remove }, palette);
  prompt.press({ name: "delete" });
  const line = plain(prompt.lines(30)).find((one) => one.startsWith("›"))!;
  expect(line).toContain(says);
  expect(line).not.toContain("current");
});

const named = (tag: string, hint: string): Option[] => [
  { value: "a", label: "the staging machine", hint, keepsHint: true, tag },
];

test.each([80, 30])("at %i columns a row keeps at least ten columns of its name", (columns) => {
  const list = named("production", "beta · /srv/a/very/long/folder/of/the/website");
  const [row] = renderList("Machines", list, createList(list), columns, palette, 12).slice(1);
  expect(row).toContain("the stagi");
  expect(row).toContain("production");
});

test("a session list at 30 columns names the current session", () => {
  const list = named("current", "just now · 2 messages");
  const lines = plain(
    deletableListPrompt(
      { title: "Choose", options: list, rows: () => 24, remove: () => ({ options: [], note: "" }) },
      palette,
    ).lines(30),
  );
  expect(lines.some((line) => line.startsWith("› the stagi"))).toBe(true);
});

test("a task row at 30 columns keeps ten columns of its name", () => {
  const rows: TaskRow[] = [
    { target: { kind: "task", id: 4 }, title: "build the pages of the website", status: "running · 3s", state: "open" },
  ];
  const lines = plain(taskListPrompt(source(rows), palette, () => 24).lines(30));
  expect(lines.some((line) => line.startsWith("› 4  build the "))).toBe(true);
});

const keys = "↑↓ select · type to filter · enter confirm · esc cancel · x delete";

test.each([
  [80, 24, [keys]],
  [30, 24, ["↑↓ select · type to filter", "enter confirm · esc cancel", "x delete"]],
  [50, 6, ["↑↓ select · enter confirm · esc cancel · x delete"]],
  [30, 6, ["↑↓ · enter · esc"]],
  [40, 6, ["↑↓ select · enter confirm · esc cancel"]],
])("at %i columns and %i rows the key row wraps, or keeps the main keys", (columns, rows, expected) => {
  expect(keyLines(keys, columns, keyRoom(rows))).toEqual(expected);
});

test("a list shows its whole key row at 30 columns", () => {
  const lines = plain(renderList("Choose", options, { filter: emptyInput, selected: 0 }, 30, palette, 24));
  expect(lines.slice(-2)).toEqual(["↑↓ select · type to filter", "enter confirm · esc cancel"]);
});

test.each([12, 16, 17, 24])("a full list with a line under its title stays in %i rows", (rows) => {
  const many = Array.from({ length: 30 }, (_, at) => ({ value: `${at}`, label: `model ${at}` }));
  const about = "It says which commands you must approve";
  const lines = renderList("6 of 6  Checks", many, createList(many), 30, palette, rows, { about });
  expect(lines.length).toBeLessThanOrEqual(rows);
  expect(plain(lines).join(" ")).toContain("approve");
});

test("on the end line, another down opens the work list, and esc goes back without leaving", () => {
  let opened = 0;
  const end = { line: "1 blocked by the sandbox · /blocked", sends: "/blocked" };
  const prompt = messagePrompt(palette, () => 24, { end, down: () => ++opened > 0 });
  const shown = () => Bun.stripANSI(prompt.lines(60).join("\n"));
  prompt.press({ name: "down" });
  expect(shown()).toContain("› 1 blocked");
  expect(prompt.press({ name: "escape" })).toBeUndefined();
  expect(shown()).not.toContain("› 1 blocked");
  prompt.press({ name: "down" });
  prompt.press({ name: "down" });
  expect(opened).toBe(1);
  expect(shown()).not.toContain("› 1 blocked");
});
