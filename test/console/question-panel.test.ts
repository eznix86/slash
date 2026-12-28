import { afterEach, beforeEach, expect, jest, test } from "bun:test";
import { createQuestionPanel, type QuestionPanel, type Answer } from "~/console/question-panel.ts";
import { createPalette } from "~/console/rendering/palette.ts";
import { isQuestions, type Question } from "~/support/question.ts";

beforeEach(() => void jest.useFakeTimers());
afterEach(() => void jest.useRealTimers());

const PAUSE_MS = 700;

const approval = (id: number, covers?: string): Question => ({
  id,
  kind: "approval",
  verb: "Run",
  reason: "pushes to a remote",
  subject: "git push",
  ...(covers === undefined ? {} : { covers }),
});

const texts = (panel: QuestionPanel, columns: number, height: number) =>
  panel.rows(columns, height).map((row) => row.text);

function screen(...questions: Question[]) {
  const answers: [number, Answer][] = [];
  const user = { isTyping: false, isUnreachable: false };
  const questionPanel = createQuestionPanel({
    palette: createPalette({ NO_COLOR: "1" }),
    repaint: () => {},
    isTyping: () => user.isTyping,
    windowRows: () => 24,
  });
  questionPanel.show(questions, async (question, answer) => {
    answers.push([question.id, answer]);
    if (user.isUnreachable) throw new Error("gone");
  });
  const press = (text: string) =>
    [...text].map((char) => questionPanel.press({ name: "text", text: char })).every((taken) => taken);
  const rows = () => Bun.stripANSI(texts(questionPanel, 80, 20).join("\n"));
  const pause = () => {
    jest.advanceTimersByTime(PAUSE_MS);
    if (questions[0]?.kind === "approval") rows();
  };
  return { questionPanel, answers, press, pause, rows, user };
}

test("keys go where they went before until no key has come for a while", () => {
  const { answers, press, pause } = screen(approval(1, "git push"));
  expect(press("y")).toBe(false);
  jest.advanceTimersByTime(PAUSE_MS - 100);
  expect(press("y")).toBe(false);
  jest.advanceTimersByTime(PAUSE_MS - 100);
  expect(press("y")).toBe(false);
  pause();
  expect(press("y")).toBe(true);
  expect(answers).toEqual([[1, { kind: "once" }]]);
});

test("a word typed at a waiting question answers nothing", () => {
  const { answers, press, pause } = screen(approval(1, "git push"));
  pause();
  expect(press("say")).toBe(false);
  expect(answers).toEqual([]);
});

test("the second y of yy does not approve the next question in the queue", () => {
  const { answers, press, pause } = screen(approval(1, "git push"), approval(2, "git push -f"));
  pause();
  press("y");
  expect(press("y")).toBe(false);
  expect(answers).toEqual([[1, { kind: "once" }]]);
  pause();
  press("y");
  expect(answers).toHaveLength(2);
});

test("the answer keys are listed once the question takes them", () => {
  const { pause, rows } = screen(approval(1, "git push origin"));
  expect(rows()).not.toContain("y once");
  pause();
  expect(rows()).toContain("a allows: git push origin\ny once · a in this session · n no");
});

test("a question that a cannot cover does not offer it and does not take it", () => {
  const { answers, press, pause, rows } = screen(approval(1));
  pause();
  expect(rows()).toContain("y once · n no");
  expect(rows()).not.toContain("a in this session");
  expect(press("a")).toBe(false);
  expect(answers).toEqual([]);
});

test("the working folder is named when it is another one", () => {
  const { rows } = screen({ ...approval(1), folder: "~/other" } as Question);
  expect(rows()).toContain("  in ~/other");
});

test("the next cost question of the same request is shown while another question waits", () => {
  const cost = (spent: number): Question => ({ id: 7, kind: "cost", spent, limit: 1, next: spent + 1 });
  const { questionPanel, answers, press, pause, rows } = screen(cost(2), approval(8));
  pause();
  press("y");
  questionPanel.show([cost(3), approval(8)]);
  expect(rows()).toContain("This answer has cost $3.00. Go on?");
  pause();
  press("y");
  expect(answers.map(([id]) => id)).toEqual([7, 7]);
});

test("a question takes no key while the user has text to send or clear, and says so", () => {
  const { questionPanel, answers, press, pause, rows, user } = screen(approval(1, "git push"));
  pause();
  user.isTyping = true;
  expect(rows()).toContain("send or clear your text to answer");
  expect(rows()).not.toContain("y once");
  expect(questionPanel.isArmed()).toBe(false);
  expect(press("a")).toBe(false);
  pause();
  expect(press("y")).toBe(false);
  expect(answers).toEqual([]);
  user.isTyping = false;
  pause();
  expect(press("y")).toBe(true);
  expect(answers).toEqual([[1, { kind: "once" }]]);
});

test("a rule that is longer than two rows is cut, and ctrl+o shows all of it", () => {
  const long = screen(approval(1, "x".repeat(300)));
  long.pause();
  expect(long.rows()).toContain("more lines · ctrl+o shows all");
  expect(long.rows()).not.toContain("x".repeat(250));
  expect(long.questionPanel.expand()).toBe(true);
  expect(long.rows().replaceAll("\n", "")).toContain("x".repeat(300));
});

test("a question whose answer could not be sent is shown again", async () => {
  const { press, pause, rows, user } = screen(approval(1, "git push"));
  user.isUnreachable = true;
  pause();
  press("y");
  expect(rows()).toBe("");
  await Promise.resolve();
  await Promise.resolve();
  expect(rows()).toContain("⚠ Run this command?");
});

test.each([
  [{ machine: "web1", host: "deploy@web1.example.com" }, "Run this on web1 (deploy@web1.example.com)?"],
  [{ machine: "web1.example.com" }, "Run this on web1.example.com?"],
])("a question names the machine, and its host once: %j", (there, line) => {
  const { pause, rows } = screen({ ...approval(1), ...there } as Question);
  pause();
  expect(rows()).toContain(line);
});

test("an approval names its terminal, its machine and the host of the machine", () => {
  const question = {
    id: 1,
    kind: "approval",
    verb: "Run",
    reason: "pushes to a remote",
    subject: "git push",
    terminal: "t1",
    machine: "web1",
    host: "deploy@web1.invalid",
  } satisfies Question;
  expect(screen(question).rows()).toContain("Run this in t1 on web1 (deploy@web1.invalid)?");
  expect(isQuestions([question])).toBe(true);
  expect(isQuestions([{ ...question, terminal: 1 }])).toBe(false);
});

const choice: Question = {
  id: 1,
  kind: "choice",
  question: "Which database?",
  choices: [{ label: "Postgres", explanation: "" }],
  several: false,
};

test("an own answer typed key by key keeps its spaces, and shows each one", () => {
  const { questionPanel, answers, press, pause, rows } = screen(choice);
  pause();
  questionPanel.press({ name: "down" });
  questionPanel.press({ name: "enter" });
  press("my ");
  expect(texts(questionPanel, 80, 20).join("\n")).toContain("› my \x1b[7m");
  press("own db");
  expect(rows()).toContain("› my own db");
  questionPanel.press({ name: "enter" });
  expect(answers).toEqual([[1, { kind: "chosen", labels: [], other: "my own db" }]]);
});

test("a reason typed key by key keeps its spaces", () => {
  const { questionPanel, answers, press, pause } = screen(approval(1));
  pause();
  press("n");
  press("not on main");
  questionPanel.press({ name: "enter" });
  expect(answers).toEqual([[1, { kind: "refused", reason: "not on main" }]]);
});

test("the answer keys stand out from their words, and yes from no", () => {
  const palette = createPalette({});
  const asking = createQuestionPanel({ palette, repaint: () => {}, isTyping: () => false, windowRows: () => 24 });
  asking.show([approval(1)], async () => {});
  jest.advanceTimersByTime(PAUSE_MS);
  const keys = texts(asking, 80, 20).at(-1);
  expect(keys).toContain(`${palette.yes("y")} ${palette.text("once")}`);
  expect(keys).toContain(`${palette.no("n")} ${palette.text("no")}`);
});

const choiceOf = (form?: { label: string; value: string }[]): Question => ({
  id: 1,
  kind: "choice",
  question: "Add this machine?",
  choices: [{ label: "Add it", explanation: "a normal machine" }],
  several: false,
  ...(form && { form }),
});

test("a form shows aligned rows between the title and the choices, wrapped under the value", () => {
  const form = [
    { label: "Host", value: `root@${"very-long-".repeat(5)}name` },
    { label: "Folder", value: "one\ntwo\u001b[2J" },
  ];
  const { questionPanel } = screen(choiceOf(form));
  const rows = texts(questionPanel, 30, 20).map(Bun.stripANSI);
  expect(rows.slice(0, 6)).toEqual([
    "⚠ Add this machine?",
    "  Host    root@very-long-very-",
    "          long-very-long-very-",
    "          long-very-long-name",
    "  Folder  one two<U+001B>[2J",
    "  › Add it · a normal machine",
  ]);
});

test("a choice without a form has its choices right under the title", () => {
  const { questionPanel } = screen(choiceOf());
  expect(texts(questionPanel, 80, 20).map(Bun.stripANSI)).toEqual([
    "● Add this machine?",
    "  › Add it · a normal machine",
    "    Something else",
    "",
    "answer keys work after a short pause",
  ]);
});

test("a form that is not rows of text is not read as a question", () => {
  const isRead = (form: unknown) => isQuestions([{ ...choiceOf(), form }]);
  expect(isRead([{ label: "Host", value: "alpha" }])).toBe(true);
  expect(isRead([{ label: "Host" }])).toBe(false);
});

test("a form that does not fit takes no yes, keeps the host in view, and takes one in a taller window", () => {
  const form = [
    { label: "Host", value: "root@example.com" },
    { label: "Folder", value: "/very/long".repeat(25) },
  ];
  const { questionPanel, answers, pause } = screen(choiceOf(form));
  const small = texts(questionPanel, 40, 8).map(Bun.stripANSI);
  expect(small).toContain("  Host    root@example.com");
  expect(small.join("\n")).toContain("make the window taller");
  expect(small.join("\n")).not.toContain("Add it ·");
  expect(small.length).toBeLessThanOrEqual(8);
  pause();
  questionPanel.press({ name: "enter" });
  expect(answers).toEqual([]);

  questionPanel.rows(80, 20);
  pause();
  questionPanel.press({ name: "enter" });
  expect(answers).toEqual([[1, { kind: "chosen", labels: ["Add it"] }]]);
});

test("with 16 colors, production stands out in reverse", () => {
  const palette = createPalette({ TERM: "xterm" });
  const asking = createQuestionPanel({ palette, repaint: () => {}, isTyping: () => false, windowRows: () => 24 });
  asking.show([{ ...approval(1), production: true } as Question], async () => {});

  expect(texts(asking, 80, 20).join("\n")).toContain("\x1b[7;1mproduction");
});

test("an inspection with more findings than three shows the rest with ctrl+o", () => {
  const found: Question = {
    id: 1,
    kind: "approval",
    verb: "Install",
    isShort: true,
    mark: "unsafe",
    reason: "one\ntwo\nthree",
    more: "four\nfive",
    subject: "npm ci",
  };
  const { questionPanel, rows } = screen(found);
  expect(rows()).toContain("⚠ Install this?  unsafe");
  expect(rows()).toContain("2 more lines · ctrl+o shows all");
  expect(rows()).not.toContain("five");
  expect(questionPanel.expand()).toBe(true);
  expect(rows()).toContain("five");
});
