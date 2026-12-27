import type { Context } from "@earendil-works/chord/context";
import {
  type ConversationId,
  defineTask,
  type EntryId,
  type EntryRecord,
  type TaskId,
  type TaskRuntime,
  type ToolExecutionApi,
  type Tx,
} from "@earendil-works/pi-durable";
import { abortJob, endThenGather, tell, type TellPhase } from "~/agent/jobs/job-phases.ts";
import { type Ending, jobsOf, titled } from "~/agent/jobs/jobs.ts";
import { CurrentMachineDoc } from "~/agent/machines/current.ts";
import type { JobLogs } from "~/agent/jobs/logs.ts";
import { reportFrom } from "~/agent/subagents/report.ts";
import { messageOf } from "~/support/message-of.ts";
import type { AgentProgress } from "~/console/components/agent-progress.ts";

type Input = { job: number; task: string };

type Phase = { phase: "work" } | TellPhase;

export type AgentSlots = (holder: TaskId, context: Context, waits: () => Promise<void>) => Promise<Disposable>;

export async function childOf(tx: Tx, task: TaskId) {
  return (await tx.scanConversations({ ownerTaskId: task }, 1)).items[0]?.id;
}

export async function holdSlot(tx: Tx, conversation: ConversationId, holder: TaskId) {
  const doc = await jobsOf(tx, conversation);
  if (!doc.slots.includes(holder)) doc.slots.push(holder);
}

export function agentJob(logs: JobLogs, takeSlot: AgentSlots) {
  async function reportOf(input: Input, runtime: TaskRuntime<Input, Phase, null, object>, context: Context) {
    let child: ConversationId | undefined;
    await runtime.commit(async (tx) => {
      child = await childOf(tx, runtime.taskId);
      return undefined;
    }, context);
    const conversation = child === undefined ? undefined : await runtime.conversation(child, context);
    if (!conversation) throw new Error("its conversation is gone");
    const request = { type: "input", content: input.task, requestId: `job:${runtime.taskId}` } as const;
    const settled = await (await conversation.submit(request, context)).wait(context);
    const report = await reportFrom(settled, (answer) => entryAt(child!, answer, runtime, context));
    if (report.kind === "failed") throw new Error(report.reason);
    return report.text;
  }

  async function entryAt(
    child: ConversationId,
    answer: EntryId,
    runtime: TaskRuntime<Input, Phase, null, object>,
    context: Context,
  ) {
    let found: EntryRecord | undefined;
    await runtime.commit(async (tx) => {
      const only = { conversationId: child, minEntryId: answer, maxEntryId: answer };
      found = (await tx.scanEntries(only, 1)).items[0];
      return undefined;
    }, context);
    return found;
  }

  return defineTask<Input, Phase, null>({
    name: "slash.agent",
    version: 1,
    initial: () => ({ phase: "work" }),
    phases: {
      work: async (task, runtime, context) => {
        using _slot = await takeSlot(runtime.taskId, context, async () => {});
        await runtime.commit(async (tx) => {
          await holdSlot(tx, runtime.conversationId, runtime.taskId);
          return undefined;
        }, context);
        let how: Ending;
        try {
          how = { kind: "reported", report: await reportOf(task.input, runtime, context) };
        } catch (error) {
          context.abortSignal?.throwIfAborted();
          how = { kind: "failed", reason: messageOf(error) };
        }
        await endThenGather(task.input.job, how, runtime, context);
      },
      tell: (_task, runtime, context) => tell(logs, runtime, context),
    },
    abort: (task, runtime, context) => abortJob(task.input.job, logs, runtime, context),
  });
}

export function agentStarts(agent: ReturnType<typeof agentJob>) {
  return async function startAgent(
    { title, task: text }: { title: string; task: string },
    configureChild: (tx: Tx, child: ConversationId) => Promise<void>,
    api: ToolExecutionApi<never> | ToolExecutionApi<AgentProgress>,
    context: Context,
  ) {
    return api.commit(async (tx) => {
      const doc = await jobsOf(tx, api.conversationId);
      const known = doc.jobs.find((job) => job.kind === "agent" && job.call === api.taskId);
      if (known) return known.id;
      const id = doc.next++;
      const task = await tx.createTask(
        agent,
        { job: id, task: text },
        { ownership: { kind: "conversation" }, background: true },
      );
      const child = await tx.createConversation({ ownership: { kind: "task", taskId: task } });
      await configureChild(tx, child.id);
      const state = { kind: "running" } as const;
      const listed = { kind: "agent", id, task, call: api.taskId, title: titled(title) } as const;
      const there = (await tx.doc(CurrentMachineDoc, child.id)).machine;
      doc.jobs.push({ ...listed, startedAt: api.now(), state, ...(there && { machine: { ...there } }) });
      return id;
    }, context);
  };
}
