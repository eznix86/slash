import type { JobInfo } from "~/agent/jobs/status.ts";
import type { Conversation } from "~/agent/conversation.ts";
import type { SubagentInfo, SubagentSteps } from "~/agent/subagents/running.ts";
import { type LeftWork, NO_WORK, workIn } from "~/commands/chat/leaving.ts";
import type { Place } from "~/sessions/place.ts";
import { type Task, taskOf } from "~/tasks/state.ts";
import type { TaskStore } from "~/tasks/store.ts";

export type Agent = SubagentInfo & Partial<Omit<SubagentSteps, "id">>;

export type Snapshot = { agents: Agent[]; commands: JobInfo[]; terminals: JobInfo[]; own: LeftWork; tasks: Task[] };

export const EMPTY: Snapshot = { agents: [], commands: [], terminals: [], own: NO_WORK, tasks: [] };

export async function readOwn(conversation: Conversation, { withSteps }: { withSteps: boolean }) {
  const [running, followed, status] = await Promise.all([
    conversation.subagents(),
    withSteps ? conversation.subagentSteps() : [],
    conversation.status(),
  ]);
  const agents: Agent[] = running.map((agent) => ({ ...agent, ...followed.find(({ id }) => id === agent.id) }));
  const ofKind = (kind: JobInfo["kind"]) => status.jobs.filter((job) => job.kind === kind);
  return { agents, commands: ofKind("command"), terminals: ofKind("terminal"), own: workIn(status) };
}

export async function readUnderWay(store: TaskStore, { kind, cwd }: Place, current: number | undefined) {
  const inScope = store
    .list()
    .filter((record) => !record.end && record.id !== current && (kind === "global" || record.folder === cwd));
  const tasks = await Promise.all(inScope.map((record) => taskOf(store, record)));
  return tasks.filter(({ state }) => state.kind === "running" || state.kind === "waiting");
}
