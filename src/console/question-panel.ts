import { dollars } from "~/console/measurements.ts";
import { editInput, emptyInput, type Input } from "~/console/prompts/input.ts";
import { type Key, typed } from "~/console/prompts/keys.ts";
import { step } from "~/console/prompts/list.ts";
import { draftText } from "~/console/prompts/message.ts";
import { clean } from "~/console/rendering/clean.ts";
import { cut } from "~/console/rendering/cut.ts";
import { flatten } from "~/console/rendering/one-line.ts";
import type { Palette } from "~/console/rendering/palette.ts";
import { exactRows, partRows, type Row, toRows } from "~/console/rendering/rows.ts";
import { gap } from "~/console/rendering/spacing.ts";
import type { FormRow, Question, Reply } from "~/support/question.ts";
import { keyed } from "~/console/rendering/key-names.ts";

export type Answer = Reply | { kind: "stop" };

export type StopKey = "cancel" | "escape";

export type Closed = "none" | "stepped" | "closed" | "stops";

export type Respond = (question: Question, answer: Answer) => Promise<void> | void;

type Approval = Extract<Question, { kind: "approval" }>;
type Choosing = Extract<Question, { kind: "choice" }>;

type State =
  | { kind: "keys" }
  | { kind: "reason"; input: Input }
  | { kind: "list"; selected: number; marked: Set<number> }
  | { kind: "other"; marked: Set<number>; input: Input };

type Open = {
  question: Question;
  identity: string;
  state: State;
  isArmed: boolean;
  isCut?: boolean;
  isLong?: boolean;
  isWhole?: boolean;
  hidesCommand?: boolean;
  pause?: Timer;
};

const OTHER = "Something else";
const COMMAND_ROWS = 6;
const COVERS_ROWS = 2;
const QUIET_MS = 700;

type AnswerKey = { key: string; does: string; tone?: "strong" | "yes" | "no" };

const YES_ONCE: AnswerKey = { key: "y", does: "once", tone: "yes" };
const NO: AnswerKey = { key: "n", does: "no", tone: "no" };
const IN_THIS_SESSION: AnswerKey = { key: "a", does: "this session" };
const EVERYWHERE: AnswerKey = { key: "g", does: "everywhere" };
const WRITING: AnswerKey[] = [
  { key: "enter", does: "send" },
  { key: "esc", does: "back" },
];

const SELECT: AnswerKey = { key: "↑↓", does: "select" };
const CHOOSE: AnswerKey[] = [
  { key: "enter", does: "choose" },
  { key: "esc", does: "no answer" },
];
const CHOOSING = [SELECT, ...CHOOSE];
const CHOOSING_SEVERAL = [SELECT, { key: "space", does: "marks" }, ...CHOOSE];

export type QuestionPanelOptions = {
  palette: Palette;
  repaint: () => void;
  isTyping: () => boolean;
  windowRows: () => number;
};

const identityOf = (question: Question) => JSON.stringify(question);

const startOf = (question: Question): State =>
  question.kind === "choice" ? { kind: "list", selected: 0, marked: new Set() } : { kind: "keys" };

const commandLines = (subject: string) => subject.split("\n").map((line) => `  ${clean(line)}`);

export function createQuestionPanel({ palette, repaint, isTyping, windowRows }: QuestionPanelOptions) {
  let waiting: Question[] = [];
  let open: Open | undefined;
  let respond: Respond = () => {};
  let answered = new Set<string>();

  function awaitQuiet(shown: Open) {
    clearTimeout(shown.pause);
    shown.isArmed = false;
    shown.pause = setTimeout(() => {
      shown.isArmed = true;
      repaint();
    }, QUIET_MS);
  }

  function follow() {
    const next = waiting.find((question) => !answered.has(identityOf(question)));
    const identity = next && identityOf(next);
    if (open?.identity !== identity) {
      clearTimeout(open?.pause);
      open = next && { question: next, identity: identity!, state: startOf(next), isArmed: false };
      if (open) awaitQuiet(open);
    }
    repaint();
  }

  const takesKeys = () => open?.isArmed === true && !isTyping();

  function reply(question: Question, answer: Answer) {
    const identity = identityOf(question);
    answered.add(identity);
    Promise.resolve(respond(question, answer)).catch(() => {
      answered.delete(identity);
      follow();
    });
    follow();
  }

  function approve(shown: Open, question: Approval, key: Key) {
    const { state } = shown;
    if (state.kind === "reason") {
      if (key.name === "escape") shown.state = { kind: "keys" };
      else if (key.name === "enter") {
        const reason = (state.input.before + state.input.after).trim();
        reply(question, { kind: "refused", ...(reason ? { reason } : {}) });
      } else shown.state = { kind: "reason", input: edited(state.input, key) };
      return true;
    }
    const letter = typed(key)?.toLowerCase();
    if (letter === "y") reply(question, { kind: "once" });
    else if (letter === "a" && question.covers !== undefined) reply(question, { kind: "always" });
    else if (letter === "g" && question.lasting) reply(question, { kind: "everywhere" });
    else if (letter === "n") shown.state = { kind: "reason", input: emptyInput };
    else return false;
    return true;
  }

  function choose(shown: Open, question: Choosing, key: Key) {
    const { state } = shown;
    const { choices, several } = question;
    const chosen = (marked: Set<number>) =>
      choices.filter((_, at) => marked.has(at)).map((choice) => clean(choice.label));
    if (state.kind === "other") {
      const written = (state.input.before + state.input.after).trim();
      if (key.name === "escape") shown.state = { kind: "list", selected: choices.length, marked: state.marked };
      else if (key.name !== "enter") shown.state = { ...state, input: edited(state.input, key) };
      else if (written) reply(question, { kind: "chosen", labels: chosen(state.marked), other: written });
      return true;
    }
    if (state.kind !== "list") return false;
    const { selected, marked } = state;
    const count = choices.length + 1;
    if (key.name === "up" || key.name === "down") {
      shown.state = { ...state, selected: step(selected, key.name === "up" ? -1 : 1, count) };
    } else if (key.name === "escape") reply(question, { kind: "dismissed" });
    else if (key.name === "text" && key.text === " " && several && selected < choices.length) {
      if (!marked.delete(selected)) marked.add(selected);
    } else if (key.name === "enter") {
      if (shown.isCut) return true;
      if (selected === choices.length) shown.state = { kind: "other", marked, input: emptyInput };
      else {
        const picked = several && marked.size > 0 ? marked : new Set([selected]);
        reply(question, { kind: "chosen", labels: chosen(picked) });
      }
    } else return false;
    return true;
  }

  function goOn(question: Question, key: Key) {
    const letter = typed(key)?.toLowerCase();
    if (letter === "y") reply(question, { kind: "goOn" });
    else if (letter === "n") reply(question, { kind: "stop" });
    else return false;
    return true;
  }

  function edited(input: Input, key: Key) {
    return key.name === "text"
      ? { before: input.before + key.text.replace(/\s+/g, " "), after: input.after }
      : editInput(input, key);
  }

  function take(shown: Open, key: Key) {
    const { question } = shown;
    switch (question.kind) {
      case "approval":
        return approve(shown, question, key);
      case "choice":
        return choose(shown, question, key);
      case "cost":
        return goOn(question, key);
      default:
        return question satisfies never;
    }
  }

  function withdraw({ question }: Open): "closed" | "stops" {
    switch (question.kind) {
      case "approval":
        reply(question, { kind: "refused" });
        return "closed";
      case "choice":
        reply(question, { kind: "dismissed" });
        return "closed";
      case "cost":
        reply(question, { kind: "stop" });
        return "stops";
      default:
        return question satisfies never;
    }
  }

  const isWriting = () => open?.state.kind === "reason" || open?.state.kind === "other";

  function close(key: StopKey): Closed {
    const shown = open;
    if (!shown) return "none";
    if (key !== "escape" || !isWriting()) return withdraw(shown);
    take(shown, { name: "escape" });
    repaint();
    return "stepped";
  }

  function press(key: Key) {
    const shown = open;
    if (!shown || key.name === "cancel") return false;
    const isTaken = takesKeys() && take(shown, key);
    if (!isTaken) awaitQuiet(shown);
    repaint();
    return isTaken;
  }

  const pending = () => waiting.filter((question) => !answered.has(identityOf(question))).length;

  function head(title: string, columns: number) {
    const left = pending();
    const count = left > 1 ? ` · 1 of ${left}` : "";
    return toRows(`● ${title}${count}`, columns).map((row) => prose(palette.text(row.text)));
  }

  const prose = (text: string): Row => ({ text, continued: false });
  const help = (text: string, columns: number) => partRows(text, columns).map((row) => prose(keyed(row.text, palette)));
  const apart = () => gap(windowRows()).map(prose);

  function keyRows(keys: AnswerKey[], columns: number) {
    const shown = keys.map(({ key, does, tone = "strong" }) => `${palette[tone](key)} ${palette.text(does)}`);
    return partRows(shown.join(palette.dim(" · ")), columns).map((row) => prose(row.text));
  }

  function answerKeys(keys: AnswerKey[], columns: number) {
    if (isTyping()) return help("send or clear your text to answer", columns);
    return open?.isArmed ? keyRows(keys, columns) : help("answer keys work after a short pause", columns);
  }

  const input = (label: string, typed: Input, columns: number) =>
    toRows(`${label} ${draftText(typed, palette, columns, 1)}`, columns);

  function commandRows(subject: string, columns: number) {
    const lines = commandLines(subject);
    return exactRows(lines.join("\n"), columns);
  }

  function fitted(rows: Row[], room: number, isWhole?: boolean) {
    const muted = (row: Row) => ({ ...row, text: palette.muted(row.text) });
    if (rows.length <= room) return rows.map(muted);
    const kept = Math.max(1, room - 1);
    const hidden = rows.length - kept;
    const hint = isWhole ? "shown above" : "ctrl+o shows all";
    return [...rows.slice(0, kept).map(muted), prose(keyed(`  … ${hidden} more lines · ${hint}`, palette))];
  }

  function approvalKeys({ verb, machine, covers, lasting }: Approval, columns: number): AnswerKey[] {
    if (covers === undefined) return [YES_ONCE, NO];
    const everywhere = lasting ? [EVERYWHERE] : [];
    if (verb === "Allow") return [YES_ONCE, IN_THIS_SESSION, ...everywhere, NO];
    const always = (what: string) => [
      YES_ONCE,
      { key: "a", does: `always in this session: ${what}` },
      ...everywhere,
      NO,
    ];
    const named = always(clean(covers));
    if (keyRows(named, columns).length <= COVERS_ROWS) return named;
    const place = machine === undefined ? "folder" : "file";
    return always(`this same ${verb === "Run" ? "command" : place}`);
  }

  function approvalRows(shown: Open, question: Approval, columns: number, height: number) {
    const { state } = shown;
    const { verb, machine, host, reason, by, folder, terminal } = question;
    const inside = terminal === undefined ? "" : ` in ${clean(terminal)}`;
    const at = host === undefined ? "" : ` (${clean(host)})`;
    const there = machine === undefined ? "" : ` on ${clean(machine)}${at}`;
    const top = [
      ...head(`${verb} this${inside}${there}? ${clean(reason)}`, columns),
      ...(by === undefined ? [] : help(`  asked by ${clean(by)}`, columns)),
      ...(folder === undefined ? [] : help(`  in ${clean(folder)}`, columns)),
    ];
    const bottom =
      state.kind === "reason"
        ? [...apart(), ...input("Why not?", state.input, columns), ...apart(), ...keyRows(WRITING, columns)]
        : [...apart(), ...answerKeys(approvalKeys(question, columns), columns)];
    const room = Math.max(1, height - top.length - bottom.length);
    const command = commandRows(question.subject, columns);
    shown.isLong = command.length > Math.min(room, COMMAND_ROWS);
    const most = shown.isWhole ? room : Math.min(room, COMMAND_ROWS);
    shown.hidesCommand = shown.isWhole && command.length > most;
    return [...top, ...fitted(command, most, shown.isWhole), ...bottom];
  }

  function formRows(form: FormRow[], columns: number) {
    const labels = form.map(({ label }) => flatten(clean(label)));
    const widest = Math.max(0, ...labels.map((label) => Bun.stringWidth(label)));
    return form.flatMap(({ value }, at) => {
      const label = `  ${labels[at]!.padEnd(widest)}  `;
      const under = " ".repeat(label.length);
      return toRows(flatten(clean(value)), Math.max(1, columns - label.length)).map(({ text }, line) =>
        prose(`${palette.dim(line === 0 ? label : under)}${palette.text(text)}`),
      );
    });
  }

  function cutForm(title: Row[], form: Row[], columns: number, height: number) {
    const hint = help("make the window taller to choose · esc no answer", columns);
    const room = Math.max(1, height - title.length - hint.length - apart().length - 1);
    const hidden = form.length - room;
    const more = hidden > 0 ? [prose(palette.dim(`  … ${hidden} more lines`))] : [];
    return [...title, ...form.slice(0, room), ...more, ...apart(), ...hint];
  }

  function choiceRows(shown: Open, question: Choosing, columns: number, height: number) {
    const { state } = shown;
    const { choices, several } = question;
    if (state.kind !== "list" && state.kind !== "other") return [];
    const selected = state.kind === "list" ? state.selected : choices.length;
    const row = (at: number, label: string, explanation: string) => {
      const box = several && at < choices.length ? (state.marked.has(at) ? "[x] " : "[ ] ") : "";
      const name = cut(`${box}${label}`, columns - 4);
      const marked = at === selected ? palette.strong(`  › ${name}`) : palette.muted(`    ${name}`);
      const room = columns - Bun.stringWidth(name) - 7;
      return prose(explanation && room > 1 ? `${marked}${palette.dim(` · ${cut(explanation, room)}`)}` : marked);
    };
    const listed = choices.map(({ label, explanation }, at) =>
      row(at, flatten(clean(label)), flatten(clean(explanation))),
    );
    const bottom =
      state.kind === "other"
        ? [...input(`  › ${OTHER}:`, state.input, columns), ...apart(), ...keyRows(WRITING, columns)]
        : [row(choices.length, OTHER, ""), ...apart(), ...answerKeys(several ? CHOOSING_SEVERAL : CHOOSING, columns)];
    const title = head(flatten(clean(question.question)), columns);
    const form = formRows(question.form ?? [], columns);
    const all = [...title, ...form, ...listed, ...bottom];
    shown.isCut = question.form !== undefined && state.kind === "list" && all.length > height;
    return shown.isCut ? cutForm(title, form, columns, height) : all;
  }

  function rowsOf(shown: Open, columns: number, height: number) {
    const { question } = shown;
    switch (question.kind) {
      case "approval":
        return approvalRows(shown, question, columns, height);
      case "choice":
        return choiceRows(shown, question, columns, height);
      case "cost":
        return [
          ...head(`This answer has cost ${dollars(question.spent)}. Go on?`, columns),
          ...apart(),
          ...answerKeys(
            [
              { ...YES_ONCE, does: `go on, up to ${dollars(question.next)}` },
              { ...NO, does: "stop" },
            ],
            columns,
          ),
        ];
      default:
        return question satisfies never;
    }
  }

  return {
    show(questions: Question[], answer?: Respond) {
      waiting = questions;
      if (answer) respond = answer;
      const here = new Set(questions.map(identityOf));
      answered = new Set([...answered].filter((identity) => here.has(identity)));
      follow();
    },
    press,
    close,
    isWriting,
    pending,
    expand() {
      if (!open?.isLong) return false;
      open.isWhole = !open.isWhole;
      repaint();
      return true;
    },
    pauseAgain() {
      if (open) awaitQuiet(open);
      repaint();
    },
    isShown: () => open !== undefined,
    isArmed: takesKeys,
    rows: (columns: number, height: number): Row[] => (open ? rowsOf(open, columns, height).slice(-height) : []),
    tooTall() {
      if (!open?.hidesCommand || open.question.kind !== "approval") return undefined;
      return commandLines(open.question.subject).join("\n");
    },
  };
}

export type QuestionPanel = ReturnType<typeof createQuestionPanel>;
