import type { Context } from "@earendil-works/chord/context";
import { hook, LiveDoc, type TaskId, ToolTask } from "@earendil-works/pi-durable";
import type { Stopped } from "~/agent/conversation.ts";
import { type FrontCalls, stoppedAgent, stoppedCommand } from "~/agent/jobs/front-calls.ts";
import type { FrontCommands } from "~/agent/jobs/front-commands.ts";
import type { Live } from "~/agent/live.ts";
import type { FrontSubagents } from "~/agent/subagents/front.ts";
import { toolCallsOf } from "~/agent/transcript/entries.ts";
import { AGENT_TOOL } from "~/console/components/agent-progress.ts";

type StopperOptions = Live & { calls: FrontCalls; commands: FrontCommands; agents: FrontSubagents };

export function stoppedBeforeStart(calls: FrontCalls) {
  return hook(ToolTask, {
    async afterTool(call, _result, api) {
      if (!calls.isCancelled(api.taskId)) return undefined;
      const { machine } = call.arguments as { machine?: string };
      const stopped = call.name === AGENT_TOOL ? stoppedAgent() : stoppedCommand({ machine });
      const { structuredOutput: _dropped, ...result } = { structuredOutput: undefined, ...stopped };
      return { ...result, diagnostics: [] };
    },
  });
}

export function frontStopper({ harness, root, calls, commands, agents }: StopperOptions) {
  async function openCalls(context: Context) {
    const slots = (await harness().snapshot(LiveDoc, root().id, context))?.tools ?? [];
    const watch = await root().watch(context);
    const made = new Map(watch.value.entries.flatMap(toolCallsOf).map((call) => [call.id, call.arguments]));
    await watch.stop();
    return slots.flatMap(({ callId, name, status, taskId }) => {
      const isInFront = status !== "done" && made.get(callId)?.background !== true;
      return isInFront && taskId !== undefined && (name === "bash" || name === AGENT_TOOL) ? [{ name, taskId }] : [];
    });
  }

  return async (context: Context): Promise<Stopped> => {
    const stopped = { commands: 0, subagents: 0, settling: 0 };
    const unstarted: TaskId[] = [];

    function cancel(task: TaskId) {
      const isCancelled = calls.cancel(task);
      if (isCancelled) unstarted.push(task);
      return isCancelled;
    }

    for (const { name, taskId } of await openCalls(context)) {
      const isAgent = name === AGENT_TOOL;
      const isStopped = (isAgent ? agents.stop(taskId) : commands.stopCall(taskId)) || cancel(taskId);
      if (!isStopped) stopped.settling++;
      else if (isAgent) stopped.subagents++;
      else stopped.commands++;
    }
    for (const task of unstarted)
      void harness()
        .abortTask(task, context)
        .catch(() => {});
    return stopped;
  };
}
