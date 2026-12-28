import type { Context } from "@earendil-works/chord/context";
import { defineExtension, hook, type ToolExecutionApi, ToolTask, wrapTool } from "@earendil-works/pi-durable";
import type { OwnLimits } from "~/agent/own-limits.ts";
import { isRulesFile } from "~/agent/risk/guarded.ts";
import { toolPath } from "~/agent/risk/place.ts";
import { searchTools } from "~/agent/subagents/explore-tools.ts";
import { TERMINAL_TOOL } from "~/console/components/tool-words.ts";
import { named } from "~/sandbox/own-rules.ts";

const DOING = { read: "reading", grep: "reading", find: "reading", write: "writing", edit: "writing" } as const;

const isGuarded = (name: string): name is keyof typeof DOING => Object.hasOwn(DOING, name);

const REPAIRS = new Set(["read", "write", "edit"]);

const startsProgram = (name: string, { action }: { action?: unknown }) =>
  name === TERMINAL_TOOL && (action === "open" || action === "type");

const SPACES = /[\u00A0\u2000-\u200A\u202F\u205F\u3000]/g;

function spellingsOf(path: string) {
  return [path, path.replace(SPACES, " ")].flatMap((one) => {
    const split = one.normalize("NFD");
    const screenshot = one.replace(/ (AM|PM)\./gi, "\u202F$1.");
    return [one, screenshot, split, one.replace(/'/g, "\u2019"), split.replace(/'/g, "\u2019")];
  });
}

export function hiddenTools(limits: OwnLimits, folder: string) {
  function searching(name: "find" | "grep") {
    return wrapTool(searchTools()[name], (base) => ({
      ...base,
      async execute(args: never, api: ToolExecutionApi, context: Context) {
        const found = await limits.read();
        const isThere = (args as { machine?: string }).machine !== undefined;
        if (isThere || found.kind !== "on") return base.execute(args, api as never, context);
        const kept = searchTools((file) => found.hidden.by(file) === undefined)[name];
        return kept.execute(args, api as never, context);
      },
    }));
  }

  return defineExtension({
    name: "sandbox-hidden",
    hooks: [
      hook(ToolTask, {
        beforeTool: async (call, api, context) => {
          const { name } = call;
          const isTerminal = startsProgram(name, call.arguments);
          if (!isTerminal && (!isGuarded(name) || call.arguments.machine !== undefined)) return undefined;
          const found = await limits.read();
          if (found.kind === "off") return undefined;
          const path = String(call.arguments.path ?? ".");
          const cwd = (await api.agent(context)).cwd ?? folder;
          if (found.kind === "broken") {
            const isRepair = REPAIRS.has(name) && isRulesFile(toolPath(path, cwd));
            return isRepair ? undefined : { block: found.say };
          }
          if (!isGuarded(name)) return undefined;
          for (const spelling of spellingsOf(path)) {
            const by = found.hidden.by(toolPath(spelling, cwd));
            if (by) return { block: `[sandbox: ${DOING[name]} ${path} is blocked: ${named(by, "files.hide")}]` };
          }
          return undefined;
        },
      }),
    ],
    wraps: [searching("find"), searching("grep")],
  });
}
