import type { Context } from "@earendil-works/chord/context";
import {
  type ConversationId,
  defineTask,
  type EntryId,
  type TaskId,
  type TaskRuntime,
  type Tx,
} from "@earendil-works/pi-durable";
import { abortJob, endThenGather, tell, type TellPhase } from "~/agent/jobs/job-phases.ts";
import { type Ending, jobsOf } from "~/agent/jobs/jobs.ts";
import type { JobLogs } from "~/agent/jobs/logs.ts";
import { limitReport } from "~/agent/subagents/report.ts";
import { messageOf } from "~/support/message-of.ts";
import { textOf } from "~/support/message-text.ts";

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
    if (settled.status === "unanswered") {
      const detail = typeof settled.detail === "string" ? `: ${settled.detail}` : "";
      throw new Error(`${settled.reason}${detail}`);
    }
    if (settled.status !== "done" || settled.type !== "input") throw new Error("it ended without a report");
    const answer = await answerIn(child!, settled.answer, runtime, context);
    if (!answer) throw new Error("it ended without a report");
    return limitReport(answer);
  }

  async function answerIn(
    child: ConversationId,
    answer: EntryId,
    runtime: TaskRuntime<Input, Phase, null, object>,
    context: Context,
  ) {
    let text = "";
    await runtime.commit(async (tx) => {
      const only = { conversationId: child, minEntryId: answer, maxEntryId: answer };
      text = textOf((await tx.scanEntries(only, 1)).items[0]?.model?.[0]).trim();
      return undefined;
    }, context);
    return text;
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
