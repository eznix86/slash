import type { Context } from "@earendil-works/chord/context";
import { defineExtension, defineTool, type ToolExecutionApi } from "@earendil-works/pi-durable";
import { actionIn, type Arguments, parameters, type TerminalAction } from "~/agent/terminals/action.ts";
import { endOf } from "~/agent/terminals/live.ts";
import type { Secret } from "~/agent/terminals/secret-prompt.ts";
import type { Held, Terminals } from "~/agent/terminals/terminals.ts";
import type { Checked, Sent, Where } from "~/agent/terminals/typing.ts";
import type { Settled, Wait } from "~/agent/terminals/waiting.ts";
import { TERMINAL_TOOL } from "~/console/components/tool-words.ts";
import { counted } from "~/support/counted.ts";

const SCROLLED_SHOWN = { lines: 100, characters: 8000 };

const DESCRIPTION =
  "Run a program that needs a real terminal and several steps: a REPL (python, node, psql), an installer that asks " +
  "questions, a debugger, npm init, a full-screen program. For everything else use bash. open starts a command, or " +
  "the user's shell without one. type sends text and then keys. read shows the screen again. close ends the program " +
  "and its children. open, type and read return the screen as a person sees it now, the place of the cursor, and the " +
  "lines that scrolled away since your last look. They return when the screen is quiet for a moment, or with until " +
  "when that text appears, so never call read in a loop. A screen row that starts with > may be shown in inverse " +
  "video, which marks a selected choice. A risky command, to open or typed into a shell, is asked about first. At " +
  "most 3 terminals are open at once. The user can open one with /tasks and type in it: ask them to do that for a " +
  "password.";

function scrolledText(lines: string[], dropped: number) {
  if (lines.length === 0) return [];
  let kept = lines.slice(-SCROLLED_SHOWN.lines);
  while (kept.length > 1 && kept.join("\n").length > SCROLLED_SHOWN.characters) kept = kept.slice(1);
  const lost = dropped + lines.length - kept.length;
  const note = lost > 0 ? ` (${counted(lost, "earlier line")} not kept)` : "";
  return [`Scrolled away since your last look${note}:`, ...kept];
}

type Look = { notes: string[] };

function lookAt({ name, title, session }: Held, { notes }: Look) {
  const state = session.state();
  const { columns, rows } = session.screen.size();
  const { lines, dropped } = session.screen.takeScrolled();
  const { row, column, isHidden } = session.screen.cursor();
  const masked = session.masked([...lines, ...session.screen.marked()]);
  const shown = masked.slice(lines.length);
  const status = state.kind === "running" ? "running" : `ended · ${endOf(state.exit)}`;
  return [
    `${name} · ${title} · ${status} · ${columns} x ${rows}`,
    ...notes,
    ...scrolledText(masked.slice(0, lines.length), dropped),
    "Screen:",
    ...(shown.length > 0 ? shown : ["(empty)"]),
    `Cursor: row ${row + 1}, column ${column + 1}${isHidden ? " (hidden)" : ""}`,
  ].join("\n");
}

function notesOn(settled: Settled | undefined, { until, milliseconds }: Wait) {
  return settled === "missing" ? [`"${until}" did not appear within ${milliseconds / 1000}s`] : [];
}

const said = (text: string, title: string) => ({
  output: [{ type: "text" as const, text }],
  details: { title },
});

const titleOf = ({ name, title }: Held) => `${name} · ${title}`;

const askTheUser = (id: string) =>
  `Do not type it. Ask the user to open ${id} with /tasks and type it, then read ${id}.`;

const PLACES = {
  program: "at another program",
  shell: "at a shell",
  elsewhere: "on another host",
  production: "on a production machine",
} satisfies Record<Where, string>;

const SECRETS = {
  hidden: (id) => `${id} hides what is typed, so it asks for a password or another secret.`,
  asked: (id) => `${id} asks for a password or another secret on the row of its cursor.`,
} satisfies Record<Secret, (id: string) => string>;

function refusalOf(id: string, sent: Exclude<Sent, { kind: "sent" }>) {
  switch (sent.kind) {
    case "changed":
      return `Not typed: ${id} was typed in or visited after this call was checked. Read it, then type again.`;
    case "moved": {
      const moved = `${id} is ${PLACES[sent.to]} now`;
      if (!sent.hasTyped) return `Not typed: ${moved}. Read it, then type again.`;
      return `Stopped before the end: ${moved}, and the rest was not typed. Read it, then type the rest.`;
    }
    case "ended":
      return sent.hasTyped
        ? "Stopped before the end: the program ended, and the rest was not typed."
        : `The program in ${id} has ended`;
    case "secret":
      if (sent.hasTyped) {
        const stopped = `Stopped before the end: ${id} now asks for a password or another secret`;
        return `${stopped}, and the rest was not typed. ${askTheUser(id)}`;
      }
      return `${SECRETS[sent.how](id)} ${askTheUser(id)}`;
  }
}

async function look(one: Held, visitsBefore: number, notes: string[], signal?: AbortSignal) {
  await one.session.free(signal);
  const typed = one.session.visits() > visitsBefore ? ["The user typed in this terminal while you waited."] : [];
  return said(lookAt(one, { notes: [...typed, ...notes] }), titleOf(one));
}

type Typing = Extract<TerminalAction, { kind: "type" }>;

async function typeInto(one: Held, { id, lines, keys, wait }: Typing, checked?: Checked, signal?: AbortSignal) {
  const { session } = one;
  const visits = session.visits();
  const sent = await session.press(lines, keys, { wait, checked, signal });
  if (sent.kind !== "sent" && !sent.hasTyped) throw new Error(refusalOf(id, sent));
  const stopped = sent.kind === "sent" ? [] : [refusalOf(id, sent)];
  return look(one, visits, [...stopped, ...notesOn(sent.settled, wait)], signal);
}

export function terminalTools(terminals: Terminals) {
  async function perform(action: TerminalAction, api: ToolExecutionApi, context: Context) {
    const signal = context.abortSignal;
    switch (action.kind) {
      case "open": {
        const { command, size, wait } = action;
        const cwd = (await api.agent(context)).cwd ?? process.cwd();
        const opened = await terminals.open({ command, size, cwd }, api, context);
        const visits = opened.session.visits();
        const settled = await opened.session.settle({ ...wait, after: opened.session.started }, signal);
        return look(opened, visits, notesOn(settled, wait), signal);
      }
      case "type": {
        const checked = terminals.takeChecked(api.taskId);
        const one = terminals.get(action.id);
        return typeInto(one, action, checked, signal);
      }
      case "read": {
        const one = terminals.get(action.id);
        const visits = one.session.visits();
        const settled = await one.session.settle(action.wait, signal);
        return look(one, visits, notesOn(settled, action.wait), signal);
      }
      case "close": {
        const { closed, wasRunning } = await terminals.close(action.id, api, context);
        const state = closed.session.state();
        const end = state.kind === "ended" ? endOf(state.exit) : "closed";
        const text = wasRunning
          ? `${closed.name} is closed. Its program was still running and was ended.`
          : `${closed.name} is closed. Its program had ended with ${end}.`;
        return said(text, wasRunning ? closed.name : `${closed.name} · ${end}`);
      }
    }
  }

  const tool = defineTool({
    name: TERMINAL_TOOL,
    description: DESCRIPTION,
    parameters,
    async execute(args: Arguments, api, context) {
      return perform(actionIn(args), api, context);
    },
  });
  return defineExtension({ name: "terminals", tools: [tool] });
}
