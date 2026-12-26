import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import type { NodeExecutionEnv } from "@earendil-works/pi-durable/env/node";
import { endGroups } from "~/support/process-group.ts";

export function endCommands(envs: readonly NodeExecutionEnv[]) {
  endGroups(envs.flatMap(commandGroups));
  for (const env of envs) void env.cleanup(context);
}

function commandGroups(env: NodeExecutionEnv) {
  return [...(env as unknown as { activeChildPids: ReadonlySet<number> }).activeChildPids];
}
