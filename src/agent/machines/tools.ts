import type { Context } from "@earendil-works/chord/context";
import {
  defineExtension,
  section,
  type ToolExecutionApi,
  type ToolRegistration,
  wrapTool,
} from "@earendil-works/pi-durable";
import { createBashTool, createEditTool, createReadTool, createWriteTool } from "@earendil-works/pi-durable/tools";
import { str } from "@earendil-works/pi-schema";
import { addressingHooks } from "~/agent/machines/addressing.ts";
import { type Current, currentMachine, hereHint } from "~/agent/machines/current.ts";
import { ASKED_FOR } from "~/agent/questions/on-machine.ts";
import { MACHINE_SEARCHES } from "~/agent/machines/search.ts";
import { exploreSearchTools } from "~/agent/subagents/explore-tools.ts";
import type { Machines } from "~/agent/machines/open-machines.ts";
import { autoTrust, isProduction } from "~/machines/production.ts";
import { type Machine, machineName, productionMark } from "~/machines/store.ts";

const ON_A_MACHINE =
  "Name of a saved machine to work on over SSH. Without it the call works on the current machine. Relative paths " +
  "start in its start folder.";

const JUDGE =
  "Only for a machine marked (production, auto): a small, fast, connected model that checks the command, as " +
  "provider/id found with available_models";

const ALSO = {
  find: " There, .gitignore is not applied.",
  grep: " There, pattern is a POSIX extended regular expression and .gitignore is not applied.",
} as const;

async function markShown(machine: Machine, saved: readonly Machine[]) {
  if ((await autoTrust(machine, saved)).kind !== "asks") return " (production, auto)";
  return (await isProduction(machine, saved)) ? " (production)" : "";
}

function currentNote(current: Current, saved: readonly Machine[]) {
  return (
    `The current machine is ${current.name}: a call without a machine works there. To work on this computer, ` +
    `${hereHint(saved)}. Terminals, memory, todos, AGENTS.md and the commands of the user stay on this computer.`
  );
}

export async function machineInstructions(saved: readonly Machine[]) {
  const listed = await Promise.all(saved.map(async (one) => `- ${machineName(one)}${await markShown(one, saved)}`));
  return [
    "Machines you can reach over SSH. To work on one, give its name as the machine argument of a tool. Without it " +
      "you work on the current machine: this computer, unless change_machine set another. Only these names work:",
    ...listed,
    "To run commands or change files on one of them, do not use ssh, scp or rsync: the tools already work there.",
    ...(saved.some((machine) => machine.production)
      ? [
          "On a production machine, the user is asked before each bash, write and edit. With nobody to ask, they are refused.",
        ]
      : []),
    ...(saved.some((machine) => productionMark(machine) === "auto")
      ? [
          "On a machine marked (production, auto), a small model can allow a bash command that only reads. Give bash " +
            "the argument judge: a small, fast, connected model found with available_models, for example a Haiku. " +
            "Without judge the user is asked.",
        ]
      : []),
  ].join("\n");
}

type Args = { machine?: string } & Record<string, unknown>;

export function machineTools(machines: Machines) {
  const isOffered = machines.saved.length > 0;

  const hasAuto = machines.saved.some((machine) => productionMark(machine) === "auto");

  function withMachine<Tool extends ToolRegistration>(tool: Tool, description: string, also: object = {}) {
    if (!isOffered) return tool.parameters;
    const { properties } = tool.parameters as { properties: object };
    return { ...tool.parameters, properties: { ...properties, machine: str({ description }), ...also } };
  }

  async function environment(name: string, api: ToolExecutionApi, context: Context) {
    const judged =
      (await api.memo<Machine>(ASKED_FOR, context)) ??
      (await api.memo<Machine>(ASKED_FOR, await machines.named(name), context));
    return machines.env(name, context, { expected: judged });
  }

  function onMachine<Tool extends ToolRegistration>(tool: Tool, also?: object) {
    return wrapTool(tool, (base) => ({
      ...base,
      parameters: withMachine(base, ON_A_MACHINE, also),
      async execute(args: Args, api: ToolExecutionApi, context: Context) {
        if (args.machine === undefined) return base.execute(args as never, api as never, context);
        const env = await environment(args.machine, api, context);
        const here = hereHint(await machines.latest());
        const diagnostic: ToolExecutionApi["diagnostic"] = (one) =>
          api.diagnostic(
            one.code === "full_output"
              ? { ...one, message: `${one.message} (a file on this computer: to read it, ${here})` }
              : one,
          );
        return base.execute(args as never, { ...api, env, diagnostic } as never, context);
      },
    }));
  }

  function searching<Tool extends ToolRegistration>(tool: Tool, name: keyof typeof MACHINE_SEARCHES) {
    return wrapTool(tool, (base) => ({
      ...base,
      parameters: withMachine(base, `${ON_A_MACHINE}${ALSO[name]}`),
      async execute(args: Args, api: ToolExecutionApi, context: Context) {
        if (args.machine === undefined) return base.execute(args as never, api as never, context);
        const env = await environment(args.machine, api, context);
        return MACHINE_SEARCHES[name](env, args, context);
      },
    }));
  }

  return defineExtension({
    name: "machines",
    sections: [
      section("machines", () => (isOffered ? machineInstructions(machines.saved) : undefined), { tag: false }),
      section(
        "current-machine",
        async ({ read, conversationId }, context) => {
          const current = await currentMachine(read, conversationId, context);
          return current && currentNote(current, await machines.latest());
        },
        { tag: false },
      ),
    ],
    hooks: addressingHooks(machines, isOffered),
    wraps: [
      onMachine(createBashTool(), hasAuto ? { judge: str({ description: JUDGE }) } : {}),
      onMachine(createReadTool()),
      onMachine(createWriteTool()),
      onMachine(createEditTool()),
      searching(exploreSearchTools.find, "find"),
      searching(exploreSearchTools.grep, "grep"),
    ],
  });
}
