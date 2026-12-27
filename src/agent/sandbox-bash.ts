import { defineExtension, wrapTool } from "@earendil-works/pi-durable";
import { createBashTool } from "@earendil-works/pi-durable/tools";
import { sandboxedEnv } from "~/agent/sandbox-env.ts";
import type { Sandbox } from "~/sandbox/sandbox.ts";
import { callerOf } from "~/sandbox/types.ts";

export function subagentSandbox(sandbox: Sandbox | undefined) {
  return defineExtension({
    name: "sandbox-bash",
    wraps: [
      wrapTool(createBashTool(), (base) => ({
        ...base,
        async execute(args, api, context) {
          if ((args as { machine?: string }).machine !== undefined) return base.execute(args, api, context);
          const env = sandboxedEnv(sandbox, api.env!, callerOf(api.taskId, "a subagent"));
          return base.execute(args, { ...api, env }, context);
        },
      })),
    ],
  });
}
