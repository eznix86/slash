import { dollars } from "~/console/measurements.ts";
import { editInput, emptyInput, type Input } from "~/console/prompts/input.ts";
import { type Key, typed } from "~/console/prompts/keys.ts";
import { step } from "~/console/prompts/list.ts";
import { draftText } from "~/console/prompts/message.ts";
import { clean, exposed } from "~/console/rendering/clean.ts";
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
  hidesSome?: boolean;
  isAnswerable?: boolean;
  pause?: Timer;
};

const OTHER = "Something else";
const COMMAND_ROWS = 6;
const COVERS_ROWS = 2;
const QUIET_MS = 700;

type AnswerKey = { key: string; does: string; tone?: "strong" | "yes" | "no" };

const YES_ONCE: AnswerKey = { key: "y", does: "once", tone: "yes" };
const NO: AnswerKey = { key: "n", does: "no", tone: "no" };
const IN_THIS_SESSION: AnswerKey = { key: "a", does: "in this session" };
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

const NOUNS = {
  Run: " command",
  Write: " file",
  Edit: " file",
  Read: " file",
  Search: " path",
  Allow: "",
} satisfies Record<Approval["verb"], string>;

function titleOf({ verb, machine, host, terminal }: Approval) {
  const inside = terminal === undefined ? "" : ` in ${exposed(terminal)}`;
  const at = host === undefined ? "" : ` (${exposed(host)})`;
  const there = machine === undefined ? "" : ` on ${exposed(machine)}${at}`;
  return `${verb} this${inside || there ? `${inside}${there}` : NOUNS[verb]}?`;
}

const commandLines = (subject: string) => subject.split("\n").map((line) => `  ${exposed(line)}`);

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
    if (!shown.isAnswerable && (letter === "y" || letter === "a" || letter === "g")) awaitQuiet(shown);
    else if (letter === "y") reply(question, { kind: "once" });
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

  const counted = () => (pending() > 1 ? ` · 1 of ${pending()}` : "");

  function head(title: string, columns: number) {
    return toRows(`● ${title}${counted()}`, columns).map((row) => prose(palette.text(row.text)));
  }

  function warned(title: string, production: boolean | undefined, columns: number) {
    const mark = production ? `  ${palette.warning("production")}` : "";
    const line = `${palette.warning("⚠")} ${palette.text(title)}${mark}${palette.text(counted())}`;
    return toRows(line, columns).map((row) => prose(row.text));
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

  function hintFor(hidden: number, columns: number, isWhole?: boolean) {
    const [more, short] = isWhole ? ["shown above", "above"] : ["ctrl+o shows all", "ctrl+o"];
    const hints = [`  … ${hidden} more lines · ${more}`, `  … ${hidden} more · ${short}`];
    return keyed(hints.find((hint) => Bun.stringWidth(hint) <= columns) ?? cut(`… ${short}`, columns), palette);
  }

  type Fitting = { paint: Palette["text"]; columns: number; isWhole?: boolean };

  function fitted(rows: Row[], room: number, { paint, columns, isWhole }: Fitting): Row[] {
    const painted = (row: Row) => ({ ...row, text: paint(row.text) });
    if (rows.length <= room) return rows.map(painted);
    if (room < 1) return [];
    if (room === 1) {
      const tail = isWhole ? " … shown above" : " … ctrl+o";
      const start = Bun.sliceAnsi(rows[0]!.text, 0, Math.max(0, columns - Bun.stringWidth(tail)));
      return [prose(`${paint(start)}${keyed(tail, palette)}`)];
    }
    const kept = rows.slice(0, room - 1);
    return [...kept.map(painted), prose(hintFor(rows.length - kept.length, columns, isWhole))];
  }

  function approvalKeys({ covers, lasting }: Approval): AnswerKey[] {
    if (covers === undefined) return [YES_ONCE, NO];
    return [YES_ONCE, IN_THIS_SESSION, ...(lasting ? [EVERYWHERE] : []), NO];
  }

  function ruleRows({ covers, exact, lasting }: Approval, columns: number) {
    if (covers === undefined || exact) return [];
    const who = lasting ? "a and g allow" : "a allows";
    return exactRows(`${who}: ${exposed(covers)}`, columns);
  }

  const reasonRows = (reason: string, columns: number) =>
    reason.split("\n").flatMap((line) => toRows(`  ${exposed(line)}`, columns));

  function headRows({ by, folder, ...question }: Approval, columns: number) {
    return [
      ...warned(titleOf(question), question.production, columns),
      ...(by === undefined ? [] : help(`  asked by ${exposed(by)}`, columns)),
      ...(folder === undefined ? [] : help(`  in ${exposed(folder)}`, columns)),
    ];
  }

  function tooShort(head: Row[], columns: number, height: number) {
    const full = help("make the window taller to answer · n no", columns);
    const hint = head.length + full.length <= height ? full : help("taller window · n no", columns);
    return [...head.slice(0, Math.max(0, height - hint.length)), ...hint];
  }

  function approvalRows(shown: Open, question: Approval, columns: number, height: number) {
    const { state } = shown;
    const { isWhole } = shown;
    const isWriting = state.kind === "reason";
    const head = headRows(question, columns);
    const command = commandRows(question.subject, columns);
    const reasons = reasonRows(question.reason, columns);
    const rule = isWriting ? [] : ruleRows(question, columns);
    const field = isWriting ? input("Why not?", state.input, columns) : [];
    const keys = isWriting ? keyRows(WRITING, columns) : answerKeys(approvalKeys(question), columns);
    const most = {
      command: isWhole ? command.length : Math.min(command.length, COMMAND_ROWS),
      reasons: reasons.length,
      rule: Math.min(rule.length, isWhole ? COMMAND_ROWS : COVERS_ROWS),
    };
    const blanks = apart().length * (isWriting ? 4 : 3);
    const used = head.length + field.length + keys.length + most.command + most.reasons + most.rule;
    const isSpaced = used + blanks <= height;
    let over = isSpaced ? 0 : used - height;
    const shrunk = (rows: number) => {
      const taken = Math.max(0, Math.min(over, rows - 1));
      over -= taken;
      return rows - taken;
    };
    const room = { reasons: shrunk(most.reasons), rule: shrunk(most.rule), command: shrunk(most.command) };
    const isTooShort = over > 0 && !isWriting;
    const isCut = room.command < command.length || room.reasons < reasons.length || room.rule < rule.length;
    shown.isAnswerable = !isTooShort;
    shown.isLong = isWhole || isCut || isTooShort;
    shown.hidesSome = isWhole && (isCut || isTooShort);
    if (isTooShort) return tooShort(head, columns, height);
    const gapped = isSpaced ? apart() : [];
    return [
      ...head,
      ...gapped,
      ...fitted(command, room.command, { paint: palette.strong, columns, isWhole }),
      ...gapped,
      ...fitted(reasons, room.reasons, { paint: palette.text, columns, isWhole }),
      ...gapped,
      ...fitted(rule, room.rule, { paint: palette.dim, columns, isWhole }),
      ...field,
      ...(isWriting ? gapped : []),
      ...keys,
    ];
  }

  function formRows(form: FormRow[], columns: number) {
    const labels = form.map(({ label }) => flatten(exposed(label)));
    const widest = Math.max(0, ...labels.map((label) => Bun.stringWidth(label)));
    return form.flatMap(({ value }, at) => {
      const label = `  ${labels[at]!.padEnd(widest)}  `;
      const under = " ".repeat(label.length);
      return toRows(flatten(exposed(value)), Math.max(1, columns - label.length)).map(({ text }, line) =>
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
    const asked = flatten((question.form ? exposed : clean)(question.question));
    const title = question.form ? warned(asked, question.production, columns) : head(asked, columns);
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
    unseen() {
      if (open) open.isAnswerable = false;
    },
    rows: (columns: number, height: number): Row[] => (open ? rowsOf(open, columns, height).slice(-height) : []),
    tooTall() {
      if (!open?.hidesSome || open.question.kind !== "approval") return undefined;
      const { subject, reason, covers, exact, lasting } = open.question;
      const who = lasting ? "a and g allow" : "a allows";
      const rule = covers === undefined || exact ? [] : [`${who}: ${exposed(covers)}`];
      const reasons = reason.split("\n").map((line) => `  ${exposed(line)}`);
      return [...commandLines(subject), "", ...reasons, ...rule].join("\n");
    },
  };
}

export type QuestionPanel = ReturnType<typeof createQuestionPanel>;
