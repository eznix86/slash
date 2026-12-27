import type { Context } from "@earendil-works/chord/context";
import { type ConversationId, type Harness, LiveDoc, type TaskId } from "@earendil-works/pi-durable";
import { childOf } from "~/agent/jobs/agent-job.ts";
import { JobsDoc } from "~/agent/jobs/jobs.ts";
import { SubagentCard } from "~/agent/subagents/card.ts";
import type { Kind } from "~/agent/subagents/kinds.ts";
import type { StepReader, Steps } from "~/agent/subagents/progress.ts";

export type SubagentInfo = {
  id: number;
  kind: Kind;
  title: string;
  model: string;
  isWaiting: boolean;
  startedAt: number;
};

export type SubagentSteps = { id: number } & Steps;

async function held(harness: Harness, root: ConversationId, context: Context) {
  const doc = await harness.snapshot(JobsDoc, root, context);
  const slots = doc?.slots ?? [];
  const agentJobs = (doc?.jobs ?? []).filter((job) => job.kind === "agent" && job.state.kind === "running");
  const tasks = [...new Set([...slots, ...agentJobs.map((job) => job.task)])];
  if (tasks.length === 0) return [];
  return harness.commit(async (tx) => {
    const found = [];
    for (const task of tasks) {
      const record = await tx.task(task);
      if (!record || record.state.status === "terminal") continue;
      const id = await childOf(tx, task);
      if (id !== undefined) found.push({ id, task, isWaiting: !slots.includes(task) });
    }
    return found;
  }, context);
}

export async function runningSubagents(harness: Harness, root: ConversationId, context: Context) {
  const running: SubagentInfo[] = [];
  for (const { id, isWaiting } of await held(harness, root, context)) {
    const conversation = await harness.conversation(id, context);
    const card = await harness.snapshot(SubagentCard, id, context);
    if (!conversation || !card) continue;
    const { model } = await conversation.agent(context);
    const { kind, title, startedAt } = card;
    running.push({ id, kind, title, startedAt, isWaiting, model: model?.modelId ?? "" });
  }
  return running;
}

export async function subagentSteps(harness: Harness, root: ConversationId, read: StepReader, context: Context) {
  const steps: SubagentSteps[] = [];
  for (const { id } of await held(harness, root, context)) {
    const conversation = await harness.conversation(id, context);
    if (!conversation) continue;
    const live = await harness.snapshot(LiveDoc, id, context);
    steps.push({ id, ...(await read(conversation, live?.tools, context)) });
  }
  return steps;
}

export async function stopSubagent(
  { harness, root }: { harness: Harness; root: ConversationId },
  id: number,
  stops: { job: (job: number) => Promise<unknown>; front: (task: TaskId) => boolean },
  context: Context,
) {
  const holder = (await held(harness, root, context)).find((one) => one.id === id);
  if (!holder) return;
  const jobs = (await harness.snapshot(JobsDoc, root, context))?.jobs ?? [];
  const job = jobs.find((one) => one.task === holder.task);
  if (job) await stops.job(job.id);
  else if (!stops.front(holder.task)) await harness.abortTask(holder.task, context);
}
