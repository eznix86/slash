import { AGENT_TOOL } from "~/console/components/agent-progress.ts";
import { type Changes, changedRows, hiddenChanges } from "~/console/components/changed-lines.ts";
import { fitted } from "~/console/components/group-fit.ts";
import { runDot } from "~/console/components/run-dot.ts";
import type { AgentProgress } from "~/console/components/agent-progress.ts";
import { hasReport, layoutAgents } from "~/console/components/agent-rows.ts";
import { type CommandDetails, commandLines, outputRows } from "~/console/components/command-details.ts";
import { type Output, outputLines } from "~/console/components/command-output.ts";
import { type Tool, TERMINAL_TOOL, toolNamed, USER_COMMAND, wordsOf } from "~/console/components/tool-words.ts";
import { flatten } from "~/console/rendering/one-line.ts";
import { cut } from "~/console/rendering/cut.ts";
import type { Palette } from "~/console/rendering/palette.ts";
import { exactRows, toRows } from "~/console/rendering/rows.ts";
import type { Block } from "~/console/rendering/screen.ts";
import { counted } from "~/support/counted.ts";
import type { ShownTodo } from "~/todos/list.ts";
import { clean } from "~/console/rendering/clean.ts";
import { type Ran, shownEnd } from "~/support/user-command.ts";

type RunningCall = { state: "running" };
type DoneCall = { state: "done"; changes?: Changes; todos?: ShownTodo[] };
type FailedCall = { state: "failed"; reason?: string; exitCode?: number };
type StoppedCall = { state: "stopped" };

export type ToolOutcome = RunningCall | DoneCall | FailedCall | StoppedCall;

export type ToolCall = {
  id: string;
  name: string;
  args: Record<string, unknown>;
  output?: Output;
  progress?: AgentProgress;
  subject?: string;
  judged?: string;
  inspected?: string;
  tried?: string[];
} & ToolOutcome;

export type SearchRoute = { subject: string; tried?: string[] };

export type ToolGroupOptions = {
  details?: { shown: boolean };
  height?: () => number;
};

export function ranCall({ id, command, end, output }: Ran, shown: "line" | "with output" = "with output"): ToolCall {
  const args = { command: clean(command) };
  const printed = shown === "with output" ? { text: output, droppedLines: 0 } : undefined;
  return { id, name: USER_COMMAND, args, output: printed, subject: shownEnd(end), state: "done" };
}

const SHOWN_OF_YOURS = 3;
const SHORTEST_TARGET = 6;

export function createToolGroup(palette: Palette, options: ToolGroupOptions = {}) {
  const { details = { shown: false }, height = () => Infinity } = options;
  let calls: ToolCall[] = [];

  function layout(columns: number) {
    const sections = layoutToolGroup(calls, columns, palette, { isShown: details.shown });
    const rowsOf = (lines: string[]) => lines.flatMap((line) => toRows(line, columns));
    const measured = sections.map(({ call, command, lines, output }) => ({
      call,
      rows: [...exactRows(command?.join("\n") ?? "", columns), ...rowsOf(lines)],
      output: output && { rows: rowsOf(output.lines), trunk: output.trunk },
    }));
    return fitted(measured, height(), palette);
  }

  const block: Block = {
    kind: "tools",
    rows: (columns) => layout(columns).flatMap((section) => section.rows),
    canMoveDown: () => calls.some((call) => call.state === "running"),
    freeze() {
      calls = [];
    },
  };

  return {
    block,
    isSettled: () => calls.every((call) => call.state !== "running"),
    comesAfterYours: ({ id, name }: ToolCall) =>
      name !== USER_COMMAND &&
      calls.some((call) => call.name === USER_COMMAND) &&
      !calls.some((call) => call.id === id),
    record(call: ToolCall) {
      const known = calls.findIndex(({ id }) => id === call.id);
      if (known < 0) calls.push(call);
      else calls[known] = call;
    },
    stream(id: string, output: Output) {
      const known = calls.findIndex((call) => call.id === id);
      const call = calls[known];
      if (call?.state === "running") calls[known] = { ...call, output };
    },
    search(id: string, route: SearchRoute) {
      const known = calls.findIndex((call) => call.id === id);
      const call = calls[known];
      if (call?.state === "running") calls[known] = { ...call, ...route };
    },
    progress(id: string, progress: AgentProgress) {
      const known = calls.findIndex((call) => call.id === id);
      const call = calls[known];
      if (call?.state === "running") calls[known] = { ...call, progress };
    },
  };
}

export function hasDetail(call: ToolCall, columns: number) {
  if (call.name === AGENT_TOOL) return hasReport(call);
  if (call.name === USER_COMMAND) {
    const isCut = String(call.args.command).includes("\n") || Bun.stringWidth(String(call.args.command)) > columns - 30;
    return isCut || (call.output !== undefined && outputLines(call.output).length > SHOWN_OF_YOURS);
  }
  if (call.name === TERMINAL_TOOL) return call.output !== undefined && outputLines(call.output).length > 0;
  if (call.state === "done" && call.changes) return hiddenChanges(call.changes) > 0;
  if (call.tried?.length) return true;
  if (call.name !== "bash") return false;
  const command = String(call.args.command ?? "");
  const { on = "" } = wordsOf(call);
  const isCut = command.includes("\n") || Bun.stringWidth(command) > columns - 12 - on.length - judgedMark(call).length;
  return isCut || (call.output !== undefined && outputLines(call.output).length > 0);
}

export type ToolLayout = { isShown: boolean };

type Laid = {
  call: ToolCall | undefined;
  command?: string[];
  lines: string[];
  output?: { lines: string[]; trunk: string };
};

export function layoutToolGroup(calls: ToolCall[], columns: number, palette: Palette, layout: ToolLayout): Laid[] {
  const { isShown } = layout;
  const agents = calls.filter((call) => call.name === AGENT_TOOL);
  const yours = calls.filter((call) => call.name === USER_COMMAND);
  const others = calls.filter((call) => call.name !== AGENT_TOOL && call.name !== USER_COMMAND);
  return [
    ...layoutOthers(others, columns, palette, layout).map((section) => noted(section, columns, palette)),
    ...layoutAgents(agents, columns, palette, layout),
    ...yours.map((call) => ({ call, ...userCommandRows(call, columns, palette, isShown) })),
  ];
}

function noted(section: Laid, columns: number, palette: Palette): Laid {
  const { call, command, lines } = section;
  if (!call?.inspected) return section;
  const row = palette.dim(cut(`  ${clean(call.inspected)}`, columns));
  if (command) return { ...section, command: [...command, row] };
  const [head = "", ...rest] = lines;
  return { ...section, lines: [head, row, ...rest] };
}

function userCommandRows(call: ToolCall, columns: number, palette: Palette, isShown: boolean) {
  const command = String(call.args.command);
  const end = ` · ${call.subject}`;
  const short = `${palette.text("● You ran")} ${palette.muted(`${cut(flatten(command), columns - 10 - end.length)}${end}`)}`;
  const ran = { verb: "You ran", command, mark: end, branch: `${palette.text("●")} `, trunk: "" };
  const whole = isShown ? commandLines(ran, palette) : undefined;
  const head = whole ? [] : [short];
  const output = outputRows({ output: call.output, trunk: "" }, columns, palette);
  if (isShown || output.length <= SHOWN_OF_YOURS) return { command: whole, lines: [...head, ...output] };
  const hidden = output.length - SHOWN_OF_YOURS;
  const more = palette.dim(`… ${counted(hidden, "line")} more`);
  return { lines: [...head, more, ...output.slice(-SHOWN_OF_YOURS)] };
}

function layoutOthers(calls: ToolCall[], columns: number, palette: Palette, layout: ToolLayout): Laid[] {
  const { isShown } = layout;
  const [only] = calls;
  if (!only) return [];
  const isGroup = calls.length > 1;
  const running = calls.findIndex((call) => call.state === "running");
  const sections = calls.map((call, index) => {
    const isLast = index === calls.length - 1;
    const branch = isGroup ? palette.dim(isLast ? "└ " : "├ ") : `${runDot([call], palette)} `;
    const mark = !isGroup && call.name === "bash" && call.state === "done" ? " ✓" : "";
    if (isShown && call.name === TERMINAL_TOOL) {
      const trunk = isGroup ? (isLast ? "  " : "│ ") : "";
      const screen = outputRows({ output: call.output, trunk }, columns, palette);
      return { call, lines: [renderCall(call, branch, mark, columns, palette), ...screen] };
    }
    if (call.state === "done" && call.changes) {
      const trunk = !isGroup ? "" : isLast ? "  " : "│ ";
      const bar = isGroup && !isLast ? "" : "│ ";
      const changed = changedRows(
        call.changes,
        { path: String(call.args.path), trunk, bar, columns, isShown },
        palette,
      );
      return { call, lines: [renderCall(call, branch, mark, columns, palette), ...changed] };
    }
    if (isShown && call.tried?.length) {
      const trunk = !isGroup ? "" : isLast ? "  " : "│ ";
      const output = { text: call.tried.join("\n"), droppedLines: 0 };
      const why = outputRows({ output, trunk }, columns, palette);
      return { call, lines: [renderCall(call, branch, mark, columns, palette), ...why] };
    }
    if (!isShown || call.name !== "bash") return { call, lines: [renderCall(call, branch, mark, columns, palette)] };

    const trunk = isGroup ? palette.dim(isLast ? "  " : "│ ") : "";
    const paint = verbPaint(call, palette);
    const details = commandDetails(call, { branch, trunk, paint, mark: `${judgedMark(call)}${mark}` });
    const plain = { ...details, trunk: isGroup ? (isLast ? "  " : "│ ") : "" };
    const command = commandLines(plain, palette);
    if (running >= 0 && index > running) return { call, command, lines: [] };
    const output = outputRows(plain, columns, palette);
    if (call.state !== "running") return { call, command, lines: output };
    return { call, command, lines: [], output: { lines: output, trunk: plain.trunk } };
  });
  if (!isGroup) return sections;
  const summary = `${runDot(calls, palette)} ${renderSummary(calls, columns - 2, palette)}`;
  return [{ call: undefined, lines: [summary] }, ...sections];
}

export function renderToolGroup(calls: ToolCall[], columns: number, palette: Palette, layout = { isShown: false }) {
  return layoutToolGroup(calls, columns, palette, layout).flatMap(({ command = [], lines, output }) => [
    ...command,
    ...lines,
    ...(output?.lines ?? []),
  ]);
}

function commandDetails(
  call: ToolCall,
  frame: Pick<CommandDetails, "branch" | "trunk" | "mark" | "paint">,
): CommandDetails {
  const command = String(call.args.command ?? call.name);
  const [verb, described] = describeCall(call, { ...wordsOf(call), target: command });
  return { verb, command: described, output: call.output, ...frame };
}

function renderSummary(calls: ToolCall[], room: number, palette: Palette) {
  const isRunning = calls.some((call) => call.state === "running");
  const failed = calls.filter((call) => call.state === "failed").length;
  const ranCommands = calls.some((call) => call.name === "bash");
  const isStopped = calls.some((call) => call.state === "stopped");
  const failure = failed > 0 ? ["✗", `${failed} failed`] : [];
  const mark = failed > 0 ? ` ${failure.join(" · ")}` : ranCommands && !isRunning && !isStopped ? " ✓" : "";
  const counts = new Map<Tool, number>();
  for (const call of calls) counts.set(toolNamed(call.name), (counts.get(toolNamed(call.name)) ?? 0) + 1);
  const sentence = [...counts]
    .map(([{ work, noun }, count]) => `${work[isRunning ? 0 : 1]} ${count === 1 ? `a ${noun}` : `${noun}s`}`)
    .join(", ");
  const summary = sentence.charAt(0).toUpperCase() + sentence.slice(1);
  const painted = failed > 0 ? ` ${failure.map(palette.removed).join(palette.dim(" · "))}` : palette.dim(mark);
  return `${palette.text(cut(summary, room - Bun.stringWidth(mark)))}${painted}`;
}

function renderCall(call: ToolCall, prefix: string, mark: string, columns: number, palette: Palette) {
  const words = wordsOf(call);
  const [long, rest] = describeCall(call, words);
  const changes = call.state === "done" ? call.changes : undefined;
  const numbers = changes ? ` +${changes.added} -${changes.removed}` : "";
  const ending = `${judgedMark(call)}${mark}`;
  const by = words.by !== undefined && (call.state === "running" || call.state === "done") ? ` · ${words.by}` : "";
  const taken = 3 + numbers.length + ending.length + by.length;
  const isTight = by !== "" && columns - taken - long.length < SHORTEST_TARGET;
  const verb = isTight ? long.replace(" the web", "") : long;
  const room = columns - taken - verb.length;
  const painted = changes ? ` ${palette.added(`+${changes.added}`)} ${palette.removed(`-${changes.removed}`)}` : "";
  return `${prefix}${verbPaint(call, palette)(verb)} ${palette.muted(cut(rest, room))}${painted}${palette.dim(`${by}${ending}`)}`;
}

function verbPaint(call: ToolCall, palette: Palette) {
  if (call.state !== "failed") return palette.text;
  const { on = "" } = wordsOf(call);
  return (verb: string) => `${palette.removed(verb.slice(0, verb.length - on.length))}${palette.text(on)}`;
}

const judgedMark = ({ judged }: ToolCall) => (judged ? ` · ${clean(judged)}` : "");

function describeCall(call: ToolCall, { verbs, target, on = "" }: ReturnType<typeof wordsOf>): [string, string] {
  const [running, done, plain] = verbs;
  switch (call.state) {
    case "running":
      return [`${running}${on}`, target];
    case "done":
      return [`${done}${on}`, target];
    case "stopped":
      return [`Stopped${on}`, target];
    case "failed":
      return call.exitCode !== undefined
        ? [`Exited ${call.exitCode}${on}`, target]
        : [`Couldn't ${plain}${on}`, `${target} · ${shortReason(call.reason ?? "it failed")}`];
  }
}

function shortReason(reason: string) {
  if (/could not find/i.test(reason)) return "text not found";
  if (/ENOENT|no such file/i.test(reason)) return "file not found";
  return reason.split(/(?<=\.)\s|\n/)[0]!.replace(/\.$/, "");
}
