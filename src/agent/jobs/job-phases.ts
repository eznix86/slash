import type { Context } from "@earendil-works/chord/context";
import type { TaskRuntime } from "@earendil-works/pi-durable";
import { type Ending, endJob, jobsOf } from "~/agent/jobs/jobs.ts";
import type { JobLogs } from "~/agent/jobs/logs.ts";
import { tellEndings } from "~/agent/jobs/notices.ts";

const GATHER_MS = 300;

export type TellPhase = { phase: "tell" };

type Runtime<Input, Phase extends { phase: string }> = TaskRuntime<Input, Phase | TellPhase, null, object>;

export async function endThenGather<Input, Phase extends { phase: string }>(
  job: number,
  how: Ending,
  runtime: Runtime<Input, Phase>,
  context: Context,
) {
  await runtime.commit(async (tx) => {
    const doc = await jobsOf(tx, runtime.conversationId);
    const listed = doc.jobs.find((one) => one.id === job);
    if (listed) endJob(listed, how, runtime.now());
    doc.slots = doc.slots.filter((holder) => holder !== runtime.taskId);
    return { status: "sleeping", until: runtime.now() + GATHER_MS, checkpoint: { phase: "tell" } };
  }, context);
}

async function ownConversation<Input, Phase extends { phase: string }>(
  runtime: Runtime<Input, Phase>,
  context: Context,
) {
  const conversation = await runtime.conversation(runtime.conversationId, context);
  if (!conversation) throw new Error("The conversation of this job is gone");
  return conversation;
}

export async function tell<Input, Phase extends { phase: string }>(
  logs: JobLogs,
  runtime: Runtime<Input, Phase>,
  context: Context,
) {
  const conversation = await ownConversation(runtime, context);
  await runtime.commit(async (tx) => {
    await tellEndings(tx, conversation, logs);
    return { status: "terminal", outcome: { status: "completed", result: null } };
  }, context);
}

export async function abortJob<Input, Phase extends { phase: string }>(
  job: number,
  logs: JobLogs,
  runtime: Runtime<Input, Phase>,
  context: Context,
) {
  const conversation = await ownConversation(runtime, context);
  await runtime.commit(async (tx) => {
    const doc = await jobsOf(tx, runtime.conversationId);
    const listed = doc.jobs.find((one) => one.id === job);
    if (listed) {
      endJob(listed, listed.stop ? { kind: "stopped", by: listed.stop } : { kind: "interrupted" }, runtime.now());
    }
    await tellEndings(tx, conversation, logs);
    return { status: "terminal", outcome: { status: "aborted" } };
  }, context);
}
