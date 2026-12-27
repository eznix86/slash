import type { Context } from "@earendil-works/chord/context";
import { defineTool, type ToolExecutionApi, wrapTool } from "@earendil-works/pi-durable";
import { createBashTool } from "@earendil-works/pi-durable/tools";
import { bool, num, obj, oneOf, opt, str } from "@earendil-works/pi-schema";
import type { Adopt, FrontCommands } from "~/agent/jobs/front-commands.ts";
import { said } from "~/agent/said.ts";

export const MOST_COMMANDS = 10;

const WHEN =
  "Set background to true for a dev server, a long test run or a build: the call returns an id at once, and you get " +
  "a message when the command ends. Then do other work, or end your answer. Never wait for it in a loop or with sleep.";

const parameters = obj({
  command: str({ description: "Bash command to execute" }),
  timeout: opt(num({ description: "Timeout in seconds (optional, no default timeout)" })),
  background: opt(
    bool({
      description:
        "Run in the background and return at once. Give the command without &: " +
        "processes that it leaves running are stopped when it ends",
    }),
  ),
  endless: opt(
    bool({
      description:
        "With background: set it for a command that does not end by itself, such as a dev server or a watcher. " +
        "A single run does not wait for it, and stops it when the run ends",
    }),
  ),
});

export type StartCommand = { command: string; timeout?: number; isEndless: boolean; machine?: string };

type Named = { title: string; text: string };

export type Controls = {
  start: (command: StartCommand, api: ToolExecutionApi, context: Context) => Promise<number>;
  list: (context: Context) => Promise<string>;
  read: (job: number, context: Context) => Promise<Named>;
  stop: (job: number, context: Context) => Promise<Named>;
};

type BashArgs = { command: string; timeout?: number; background?: boolean; endless?: boolean; machine?: string };

type BashOptions = { start: Controls["start"]; adopt: Adopt; front: FrontCommands };

export function backgroundBash({ start, adopt, front }: BashOptions) {
  return wrapTool(createBashTool(), (base) => ({
    ...base,
    description: `${base.description} ${WHEN}`,
    parameters,
    async execute(args: BashArgs, api, context) {
      const { command, timeout, endless = false, machine } = args;
      if (!args.background) {
        const execute = (watched: typeof api) => base.execute(args, watched, context);
        return front.run({ command: { command, timeout, machine }, api, context, execute, adopt });
      }
      const id = await start({ command, timeout, isEndless: endless, machine }, api, context);
      const text = `Started in the background as command ${id}. You get a message when it ends.`;
      return { ...said(text), structuredOutput: { output: text, truncated: false, exitCode: 0 } };
    },
  }));
}

export function backgroundTool(controls: Omit<Controls, "start">) {
  return defineTool({
    name: "background",
    description:
      "See and stop what you started in the background with bash or agent. list shows each with its id and state. " +
      "read shows the output of a command so far, or the progress or report of a subagent. stop ends one. " +
      "You get a message when one ends, so do not call this in a loop to wait.",
    parameters: obj({
      action: oneOf(["list", "read", "stop"]),
      id: opt(num({ description: "The id, for read and stop" })),
    }),
    replay: "safe",
    async execute({ action, id }, _api, context) {
      if (action === "list") return said(await controls.list(context));
      if (id === undefined) throw new Error(`${action} needs an id`);
      const { title, text } = await controls[action](id, context);
      return { ...said(text), details: { title } };
    },
  });
}
