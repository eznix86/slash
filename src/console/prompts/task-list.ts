import { editInput, emptyInput } from "~/console/prompts/input.ts";
import { type Key, typed } from "~/console/prompts/keys.ts";
import { createCursor, isRemovalKey } from "~/console/prompts/item-list.ts";
import { matching, windowAt } from "~/console/prompts/list.ts";
import { createPressAgain } from "~/console/prompts/press-again.ts";
import type { Prompt } from "~/console/prompts/prompt.ts";
import { clean } from "~/console/rendering/clean.ts";
import { cut } from "~/console/rendering/cut.ts";
import type { Palette } from "~/console/rendering/palette.ts";
import { keyed } from "~/console/rendering/key-names.ts";
import { FILTER_KEY, keyLines, keyRoom } from "~/console/rendering/key-rows.ts";
import { gap, nothingAround } from "~/console/rendering/spacing.ts";

export type RowTarget =
  | { kind: "task"; id: number }
  | { kind: "job"; task: number; job: number }
  | { kind: "terminal"; task: number; job: number; isHere: boolean }
  | { kind: "schedule"; task: number; schedule: string }
  | { kind: "saved"; schedule: string }
  | { kind: "agent"; id: number }
  | { kind: "command"; job: number }
  | { kind: "all" }
  | { kind: "session"; id: string; directory: string; isLive: boolean };

export type TaskRow = {
  target: RowTarget;
  title: string;
  status: string;
  state: "open" | "silent" | "ended" | "under";
  heading?: string;
  label?: string;
  lead?: string;
  losesChanges?: boolean;
  message?: string;
  section?: string;
  keeps?: number;
  cannotDelete?: string;
  entry?: RowKeys["entry"];
};

export type RowKeys = {
  entry: "open" | "read" | "type" | "choose";
  removal: "stop" | "remove" | "close" | "delete" | "none";
  canContinue: boolean;
};

export type TaskSource = {
  title: string;
  empty: string;
  rows: () => readonly TaskRow[];
  problem: () => string | undefined;
  confirm: (target: RowTarget) => void;
  leaving?: () => string | undefined;
  keys?: (row: RowKeys | undefined) => string;
  holdsChoice?: boolean;
  fillsScreen?: boolean;
  footnote?: () => string | undefined;
  filters?: boolean;
  startAt?: () => RowTarget | undefined;
  isOver?: () => boolean;
};

export type TaskAnswer = { kind: "read" | "open" | "continue"; target: RowTarget } | { kind: "closed" };

const MOST_ROWS = 10;
const ROWS_AROUND_TASKS = 4;
const ROWS_AROUND_A_SCREEN = 5;
const LONGEST_TITLE = 40;
const LONGEST_WITH_MESSAGE = 56;
const LONGEST_MESSAGE = 24;
const STATUS_ROOM = 23;
const LEAST_TITLE = 12;
const FILTER = "Filter: ";
const LOSING = "x again deletes its changes that were not delivered";

function keyOf(target: RowTarget) {
  switch (target.kind) {
    case "task":
    case "agent":
      return `${target.kind} ${target.id}`;
    case "job":
    case "terminal":
      return `${target.kind} ${target.task} ${target.job}`;
    case "command":
      return `${target.kind} ${target.job}`;
    case "schedule":
      return `${target.kind} ${target.task} ${target.schedule}`;
    case "saved":
      return `${target.kind} ${target.schedule}`;
    case "session":
      return `${target.kind} ${target.directory} ${target.id}`;
    case "all":
      return target.kind;
    default:
      return target satisfies never;
  }
}

function fitted({ title, message }: TaskRow, room: number, widest: number) {
  if (message === undefined) return cut(clean(title), room);
  const tail = cut(clean(message), Math.min(LONGEST_MESSAGE, Math.floor(widest / 2)));
  return `${cut(clean(title), room - Bun.stringWidth(tail) - 3)} · ${tail}`;
}

function removalOf({ target, state }: TaskRow): RowKeys["removal"] {
  switch (target.kind) {
    case "task":
      return state === "ended" ? "remove" : "stop";
    case "job":
    case "agent":
    case "command":
      return "stop";
    case "terminal":
      return target.isHere ? "stop" : "close";
    case "schedule":
    case "saved":
      return "remove";
    case "session":
      return "delete";
    case "all":
      return "none";
  }
}

function entryOf({ target, state, entry }: TaskRow): RowKeys["entry"] {
  if (entry) return entry;
  switch (target.kind) {
    case "task":
      return state === "open" ? "open" : "read";
    case "terminal":
      return target.isHere ? "type" : "read";
    case "saved":
    case "agent":
    case "command":
    case "all":
      return "open";
    case "job":
    case "schedule":
      return "read";
    case "session":
      return target.isLive ? "open" : "choose";
  }
}

function labelOf({ target, label }: TaskRow) {
  if (label !== undefined) return label;
  switch (target.kind) {
    case "task":
      return String(target.id);
    case "saved":
      return target.schedule;
    case "job":
    case "terminal":
    case "schedule":
      return "└";
    case "agent":
    case "command":
    case "session":
    case "all":
      return "";
  }
}

function narrowed(rows: readonly TaskRow[], filter: string) {
  if (!filter) return rows;
  const groups: TaskRow[][] = [];
  for (const row of rows) {
    if (row.state === "under" && groups.length > 0) groups.at(-1)!.push(row);
    else groups.push([row]);
  }
  const options = groups.map((group, at) => ({
    value: String(at),
    label: group.map((row) => row.title).join(" "),
    hint: group.map((row) => `${row.status} ${labelOf(row)}`).join(" "),
  }));
  const list = { filter: { before: filter, after: "" }, selected: 0 };
  return matching(options, list).flatMap((option) => groups[Number(option.value)]!);
}

const canContinue = ({ target, state }: TaskRow) => target.kind === "task" && state === "ended";

export function taskListPrompt(
  source: TaskSource,
  palette: Palette,
  rows: () => number,
  around: () => number = nothingAround,
): Prompt<TaskAnswer> {
  let filter = emptyInput;
  let isMarkedByX = false;
  let hasStarted = false;
  const typedFilter = () => filter.before + filter.after;
  const cursor = createCursor(
    () => narrowed(source.rows(), typedFilter()),
    (row) => keyOf(row.target),
  );
  const marks = createPressAgain();
  let repaint = () => {};
  let warned: { key: string; question: string } | undefined;
  const removalMark = (task: TaskRow) => `${removalOf(task)} ${keyOf(task.target)}`;

  function selected() {
    const first = hasStarted ? undefined : source.startAt?.();
    if (first) cursor.start(keyOf(first));
    hasStarted ||= first !== undefined;
    if (source.holdsChoice) cursor.keepIfNoneChosen();
    return cursor.selected();
  }

  function pressRemoval(isX: boolean) {
    const { item: task } = selected();
    if (!task || removalOf(task) === "none") return;
    cursor.keep();
    if (marks.marked() !== removalMark(task)) isMarkedByX = isX;
    marks.press(removalMark(task), () => {
      if (task.cannotDelete !== undefined) return;
      source.confirm(task.target);
      repaint();
    });
  }

  function taskLines(columns: number, taken: number) {
    const { items: tasks, index } = selected();
    if (tasks.length === 0) return [palette.dim(`  ${typedFilter() ? "no match" : source.empty}`)];
    const opensSection = (at: number) => tasks[at]!.section !== tasks[at - 1]?.section;
    const headingOf = (at: number) => tasks[at]!.heading ?? (opensSection(at) ? tasks[at]!.section : undefined);
    const headings = tasks.filter((_, at) => headingOf(at) !== undefined).length;
    const room = rows() - ROWS_AROUND_A_SCREEN - taken - headings;
    const most = Math.max(1, source.fillsScreen ? room : Math.min(MOST_ROWS, rows() - ROWS_AROUND_TASKS - taken));
    const first = windowAt(index, tasks.length, most);
    const widest = (texts: string[]) => Math.max(...texts.map((text) => Bun.stringWidth(text)));
    const numbers = widest(tasks.map(labelOf));
    const besideStatus = columns - numbers - 6 - STATUS_ROOM;
    const widened = Math.max(LONGEST_TITLE, Math.min(LONGEST_WITH_MESSAGE, besideStatus));
    const longest = tasks.some((task) => task.message !== undefined) ? widened : LONGEST_TITLE;
    const kept = Math.max(0, ...tasks.map((task) => task.keeps ?? 0));
    const besideKept = kept ? Math.max(LEAST_TITLE, columns - numbers - 6 - kept) : longest;
    const fitting = Math.min(longest, besideKept, Math.max(1, columns - numbers - 4));
    const titleOf = (task: TaskRow, room: number) => {
      const before = task.lead ? `${task.lead}  ` : "";
      return `${before}${fitted(task, room - before.length, fitting - before.length)}`;
    };
    const titles = Math.min(fitting, widest(tasks.map((task) => titleOf(task, fitting))));
    const lines = tasks.slice(first, first + most).flatMap((task, at) => {
      const title = titleOf(task, titles);
      const label = numbers > 0 ? `${labelOf(task).padStart(numbers)}  ` : "";
      const name = `${label}${title}${" ".repeat(titles - Bun.stringWidth(title))}`;
      const asked = task.cannotDelete ?? `press x again to ${removalOf(task)}`;
      const status = marks.marked() === removalMark(task) ? asked : clean(task.status);
      const shown = first + at === index ? palette.strong(`› ${name}`) : palette.muted(`  ${name}`);
      const room = columns - Bun.stringWidth(name) - 4;
      const row = room > 1 ? `${shown}  ${palette.dim(cut(status, room))}` : shown;
      const heading = headingOf(first + at);
      return heading === undefined ? [row] : [palette.muted(`  ${cut(clean(heading), columns - 2)}`), row];
    });
    if (tasks.length > most) lines.push(palette.dim(`  … ${tasks.length - most} more`));
    return lines;
  }

  function choose(kind: "read" | "open" | "continue", target: RowTarget) {
    const staysHere = kind === "read" || ["agent", "command", "terminal", "all"].includes(target.kind);
    const question = staysHere ? undefined : source.leaving?.();
    const key = `${kind} ${keyOf(target)}`;
    if (question !== undefined && warned?.key !== key) {
      warned = { key, question };
      return undefined;
    }
    return { answer: { kind, target } };
  }

  function keysFor(task: TaskRow | undefined) {
    const row = task && { entry: entryOf(task), removal: removalOf(task), canContinue: canContinue(task) };
    if (source.keys) return source.keys(row);
    const onward = row?.canContinue ? " · c continue" : "";
    const filtering = source.filters ? ` · ${FILTER_KEY}` : "";
    return `↑↓ select${filtering} · enter ${row?.entry ?? "read"}${onward} · x ${row?.removal ?? "remove"} · esc close`;
  }

  function narrow(key: Key, startsWithX: boolean) {
    const text = typed(key);
    const before = typedFilter();
    if (startsWithX && text !== undefined) filter = editInput(emptyInput, { name: "text", text: `x${text}` });
    else filter = editInput(filter, key);
    if (typedFilter() === before) return;
    const first = narrowed(source.rows(), typedFilter())[0];
    if (first) cursor.start(keyOf(first.target));
  }

  return {
    takesEscape: true,
    opens(take) {
      repaint = () => take(source.isOver?.() ? { answer: { kind: "closed" } } : undefined);
      return marks;
    },
    lines(columns, news) {
      const problem = source.problem();
      const { item: task } = selected();
      const footnote = source.footnote?.();
      const isLosing = task?.losesChanges && marks.marked() === removalMark(task);
      const apart = gap(rows());
      const help = keyLines(keysFor(task), columns, keyRoom(rows()));
      const notes = [
        ...(footnote ? [palette.dim(cut(footnote, columns))] : []),
        ...(problem ? [palette.text(cut(problem, columns))] : []),
        ...(warned ? [palette.text(cut(warned.question, columns))] : []),
        ...(isLosing ? [palette.text(cut(LOSING, columns))] : []),
      ];
      const typed = typedFilter();
      const filtering = `${palette.dim(FILTER.trimEnd())} ${cut(typed, columns - FILTER.length)}`;
      const under = typed ? [filtering] : apart;
      return [
        ...(source.title ? [palette.text(source.title), ...under] : []),
        ...taskLines(columns, apart.length * 2 + around() + notes.length + help.length - 1),
        ...notes,
        ...apart,
        ...(news ? [news] : []),
        ...help.map((line) => keyed(line, palette)),
      ];
    },
    press(key) {
      marks.hold();
      if (key.name !== "enter" && !(key.name === "text" && key.text === "c")) warned = undefined;
      const isUnfiltered = typedFilter() === "";
      if (isRemovalKey(key) && isUnfiltered) return void pressRemoval(key.name === "text");
      const startsWithX = marks.marked() !== undefined && isMarkedByX;
      marks.forget();
      const { item: task } = selected();
      if (key.name === "escape") return { answer: { kind: "closed" } };
      if (key.name === "enter" && task) return choose(entryOf(task) === "read" ? "read" : "open", task.target);
      if (isUnfiltered && typed(key) === "c" && task && canContinue(task)) {
        return choose("continue", task.target);
      }
      if (key.name === "up" || key.name === "down") cursor.move(key.name === "up" ? -1 : 1);
      else if (source.filters) narrow(key, startsWithX);
      return undefined;
    },
  };
}
