import type { LineReader } from "~/console/prompts/line-reader.ts";
import type { QuestionPanel, Respond, Answer } from "~/console/question-panel.ts";
import {
  type AnswerKey,
  type Approval,
  approvalKeys,
  type Choosing,
  commandLines,
  costKeys,
  costTitle,
  identityOf,
  OTHER,
  reasonLines,
  ruleLine,
  titleOf,
} from "~/console/question-words.ts";
import { clean, exposed } from "~/console/rendering/clean.ts";
import { flatten } from "~/console/rendering/one-line.ts";
import type { Question } from "~/support/question.ts";

export type PlainQuestionsOptions = {
  write: (text: string) => void;
  readLines: (reader: LineReader) => Disposable;
};

type Step = { kind: "answer"; answer: Answer } | { kind: "words"; marked: number[] } | { kind: "again" };

type State = { kind: "choosing" } | { kind: "words"; marked: number[] };

type Open = {
  question: Question;
  identity: string;
  asked: string;
  state: State;
  isPrompted: boolean;
  reading?: Disposable;
};

const AGAIN: Step = { kind: "again" };

const answered = (answer: Answer): Step => ({ kind: "answer", answer });

const keyLine = (keys: AnswerKey[]) => `${keys.map(({ key, does }) => `${key} ${does}`).join(" · ")}: `;

function approvalLines(question: Approval, counted: string) {
  const { by, folder, production, subject, reason, more, mark } = question;
  const marks = [production ? "production" : undefined, mark].filter((word) => word !== undefined);
  const rule = ruleLine(question);
  return [
    `⚠ ${titleOf(question)}${marks.map((word) => `  ${word}`).join("")}${counted}`,
    ...(by === undefined ? [] : [`  asked by ${exposed(by)}`]),
    ...(folder === undefined ? [] : [`  in ${exposed(folder)}`]),
    "",
    ...commandLines(subject),
    "",
    ...reasonLines(reason),
    ...(more ? reasonLines(more) : []),
    ...(rule === undefined ? [] : ["", rule]),
  ];
}

function choiceLines({ question, choices, form, production }: Choosing, counted: string) {
  const read = form ? exposed : clean;
  const mark = production ? "  production" : "";
  const widest = Math.max(0, ...(form ?? []).map(({ label }) => Bun.stringWidth(flatten(exposed(label)))));
  const rows = (form ?? []).map(
    ({ label, value }) => `  ${flatten(exposed(label)).padEnd(widest)}  ${flatten(exposed(value))}`,
  );
  const listed = choices.map(({ label, explanation }, at) => {
    const why = flatten(clean(explanation));
    return `  ${at + 1}  ${flatten(clean(label))}${why ? ` · ${why}` : ""}`;
  });
  return [`${form ? "⚠" : "●"} ${flatten(read(question))}${mark}${counted}`, ...rows, ...listed, `  0  ${OTHER}`];
}

function linesOf(question: Question, counted: string) {
  switch (question.kind) {
    case "approval":
      return approvalLines(question, counted);
    case "choice":
      return choiceLines(question, counted);
    case "cost":
      return [`● ${costTitle(question)}${counted}`];
    default:
      return question satisfies never;
  }
}

function promptOf(question: Question, state: State) {
  switch (question.kind) {
    case "approval":
      return keyLine(approvalKeys(question));
    case "choice":
      if (state.kind === "words") return `${OTHER}: `;
      return question.several ? "Numbers, with commas: " : "Number: ";
    case "cost":
      return keyLine(costKeys(question));
    default:
      return question satisfies never;
  }
}

function approve(question: Approval, typed: string): Step {
  const [first = "", ...rest] = typed.split(/\s+/);
  const letter = first.toLowerCase();
  if (!approvalKeys(question).some(({ key }) => key === letter)) return AGAIN;
  if (letter === "n") {
    const reason = rest.join(" ");
    return answered({ kind: "refused", ...(reason ? { reason } : {}) });
  }
  if (rest.length > 0) return AGAIN;
  if (letter === "a") return answered({ kind: "always" });
  return answered({ kind: letter === "g" ? "everywhere" : "once" });
}

const labelsOf = ({ choices }: Choosing, marked: number[]) =>
  choices.filter((_, at) => marked.includes(at + 1)).map((choice) => clean(choice.label));

function choose(question: Choosing, state: State, typed: string): Step {
  if (state.kind === "words") {
    if (!typed) return AGAIN;
    return answered({ kind: "chosen", labels: labelsOf(question, state.marked), other: typed });
  }
  if (!/^\d+(\s*,\s*\d+)*$/.test(typed)) return AGAIN;
  const numbers = typed.split(",").map(Number);
  if (numbers.some((number) => number > question.choices.length)) return AGAIN;
  if (!question.several && numbers.length > 1) return AGAIN;
  if (numbers.includes(0)) return { kind: "words", marked: numbers };
  return answered({ kind: "chosen", labels: labelsOf(question, numbers) });
}

function stepOf(question: Question, state: State, typed: string): Step {
  switch (question.kind) {
    case "approval":
      return approve(question, typed);
    case "choice":
      return choose(question, state, typed);
    case "cost": {
      const letter = typed.toLowerCase();
      if (letter !== "y" && letter !== "n") return AGAIN;
      return answered({ kind: letter === "y" ? "goOn" : "stop" });
    }
    default:
      return question satisfies never;
  }
}

function withdrawn(question: Question): Answer {
  switch (question.kind) {
    case "approval":
      return { kind: "refused" };
    case "choice":
      return { kind: "dismissed" };
    case "cost":
      return { kind: "stop" };
    default:
      return question satisfies never;
  }
}

export function createPlainQuestions({ write, readLines }: PlainQuestionsOptions): QuestionPanel {
  let waiting: Question[] = [];
  let open: Open | undefined;
  let respond: Respond = () => {};
  let replied = new Set<string>();

  const unanswered = () => waiting.filter((question) => !replied.has(identityOf(question)));

  function leave() {
    if (!open) return;
    if (open.isPrompted) write("\n");
    open.reading?.[Symbol.dispose]();
    open = undefined;
  }

  function prompt(shown: Open) {
    shown.isPrompted = true;
    write(promptOf(shown.question, shown.state));
  }

  function ask(shown: Open) {
    if (shown.isPrompted) write("\n");
    shown.isPrompted = false;
    write(shown.asked);
  }

  function take(shown: Open, typed: string | undefined) {
    if (open !== shown) return "taken";
    if (typed === undefined) {
      reply(shown.question, withdrawn(shown.question), { isRetried: false });
      return "taken";
    }
    shown.isPrompted = false;
    const step = stepOf(shown.question, shown.state, typed.trim());
    if (step.kind === "answer") {
      reply(shown.question, step.answer, { isRetried: true });
      return "taken";
    }
    if (step.kind === "words") shown.state = { kind: "words", marked: step.marked };
    return "again";
  }

  function follow() {
    const [next] = unanswered();
    const identity = next && identityOf(next);
    if (open?.identity === identity) return;
    leave();
    if (!next) return;
    const counted = unanswered().length > 1 ? ` · 1 of ${unanswered().length}` : "";
    const shown: Open = {
      question: next,
      identity: identity!,
      asked: `\n${linesOf(next, counted).join("\n")}\n`,
      state: { kind: "choosing" },
      isPrompted: false,
    };
    open = shown;
    ask(shown);
    shown.reading = readLines({
      ready: () => prompt(shown),
      line: (typed) => take(shown, typed),
      returned: () => ask(shown),
    });
  }

  function reply(question: Question, answer: Answer, { isRetried }: { isRetried: boolean }) {
    const identity = identityOf(question);
    replied.add(identity);
    Promise.resolve(respond(question, answer)).catch(() => {
      if (!isRetried) return;
      replied.delete(identity);
      follow();
    });
    follow();
  }

  return {
    show(questions, answer) {
      waiting = questions;
      if (answer) respond = answer;
      const here = new Set(questions.map(identityOf));
      replied = new Set([...replied].filter((identity) => here.has(identity)));
      follow();
    },
    press: () => false,
    close: () => "none",
    isWriting: () => false,
    pending: () => unanswered().length,
    expand: () => false,
    pauseAgain() {},
    isShown: () => open !== undefined,
    isArmed: () => false,
    unseen() {},
    rows: () => [],
    tooTall: () => undefined,
  };
}
