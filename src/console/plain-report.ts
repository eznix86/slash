import { COMMAND_NAME } from "~/config/name.ts";
import { AGENT_TOOL } from "~/console/components/agent-progress.ts";
import { outputLines } from "~/console/components/command-output.ts";
import { agentTail, agentTitle } from "~/console/components/agent-rows.ts";
import type { ToolCall } from "~/console/components/tool-group.ts";
import { USER_COMMAND } from "~/console/components/tool-words.ts";
import { clean } from "~/console/rendering/clean.ts";
import { flatten, oneLine } from "~/console/rendering/one-line.ts";
import type { Report } from "~/console/report.ts";
import {
  MACHINE_TOOLS,
  MODELS_TOOL,
  NAME_SESSION_TOOL,
  onMachine,
  REMEMBER_TOOL,
  TERMINAL_TOOL,
  wordsOf,
} from "~/console/components/tool-words.ts";
import { tally } from "~/todos/list.ts";

export function plainReport(write: (text: string) => void): Report {
  const line = (text: string) => write(`${text}\n`);
  let standing: string | undefined;
  return {
    intro: line,
    sent: (text) => line(`› ${text}`),
    measurements: line,
    changes: line,
    aside: line,
    print: line,
    note: line,
    verbatim: line,
    warn: (text) => line(`warning: ${text}`),
    fail: (text) => line(`${COMMAND_NAME}: ${text}`),
    tool(call) {
      const name = oneLine(clean(call.name));
      if (call.name === "todos" && call.state !== "failed") {
        if (call.state === "done" && call.todos) line(`todos ${tally(call.todos)}`);
        return;
      }
      if (call.name === AGENT_TOOL) return agentLine(call, line);
      if ([REMEMBER_TOOL, TERMINAL_TOOL, NAME_SESSION_TOOL, MODELS_TOOL, ...MACHINE_TOOLS].includes(call.name))
        return doneLine(call, line);
      if (call.name === USER_COMMAND) return userCommandLines(call, line);
      const { on, target } = onMachine(call.name, call.args, mainArgument(call.args));
      const where = on && ` ${oneLine(clean(on))}`;
      const which = `${name}${where.replace(/ ·$/, "")}`;
      if (call.inspected) line(oneLine(clean(call.inspected)));
      if (call.state === "running") line(`tool ${name}${where} ${oneLine(clean(target))}`);
      if (call.state === "stopped") line(`${which} stopped`);
      if (call.state === "failed") line(`${which} failed: ${oneLine(clean(call.reason ?? ""))}`);
    },
    toolOutput() {},
    toolProgress() {},
    toolSearch() {},
    working({ word, asides }) {
      if (asides && word !== standing) line((standing = word));
    },
  };
}

function userCommandLines(call: ToolCall, line: (text: string) => void) {
  line(`● You ran ${flatten(clean(String(call.args.command)))} · ${call.subject}`);
  if (!call.output) return;
  for (const { kind, text } of outputLines(call.output)) line(kind === "more" ? text : `│ ${text}`);
}

function doneLine(call: ToolCall, line: (text: string) => void) {
  const { verbs, target } = wordsOf(call);
  const what = oneLine(clean(target));
  if (call.state === "done") line(`${verbs[1]} ${what}`.trimEnd());
  if (call.state === "failed") line(`Couldn't ${verbs[2]} ${what} · ${oneLine(clean(call.reason ?? ""))}`);
  if (call.state === "stopped") line(`Stopped ${what}`);
}

function agentLine(call: ToolCall, line: (text: string) => void) {
  const title = oneLine(clean(agentTitle(call)));
  switch (call.state) {
    case "running":
      return line(`tool ${AGENT_TOOL} ${oneLine(clean(String(call.args.kind ?? "")))}: ${title}`);
    case "done":
      if (call.progress?.kind === "background") return line(`${AGENT_TOOL} ${title} started in the background`);
      return line([`${AGENT_TOOL} ${title} done`, ...agentTail(call.progress)].join(" · "));
    case "failed":
      return line(`${AGENT_TOOL} ${title} failed: ${oneLine(clean(call.reason ?? ""))}`);
    case "stopped":
      return line(`${AGENT_TOOL} ${title} stopped`);
    default:
      return call satisfies never;
  }
}

function mainArgument(args: Record<string, unknown>) {
  return String(args.command ?? args.path ?? args.query ?? args.url ?? JSON.stringify(args));
}
