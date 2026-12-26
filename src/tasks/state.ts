import type { JobInfo } from "~/agent/jobs/status.ts";
import type { ScheduleInfo } from "~/agent/schedules/status.ts";
import { askHost } from "~/tasks/protocol.ts";
import type { TaskEnd, TaskRecord } from "~/tasks/record.ts";
import type { TaskStore } from "~/tasks/store.ts";

type Live = { kind: "running" | "waiting"; asking: boolean; jobs: JobInfo[]; schedules: ScheduleInfo[] };

export type TaskState = Live | { kind: "notResponding" } | { kind: "interrupted" } | TaskEnd;

export const jobsIn = (state: TaskState) => ("jobs" in state ? state.jobs : []);

export const schedulesIn = (state: TaskState) => ("schedules" in state ? state.schedules : []);

export type Task = { record: TaskRecord; state: TaskState };

export const isAsking = (state: TaskState) => "asking" in state && state.asking;

export function isUnderWay({ kind }: TaskState) {
  return kind === "running" || kind === "waiting" || kind === "notResponding";
}

export async function taskOf(store: TaskStore, record: TaskRecord): Promise<Task> {
  if (record.end) return { record, state: record.end };
  const isAlive = store.isAlive(record.id);
  const live = isAlive ? await liveState(store.socketPath(record.socket)) : undefined;
  if (live) return { record, state: live };
  const latest = store.read(record.id) ?? record;
  if (latest.end) return { record: latest, state: latest.end };
  return { record, state: { kind: isAlive && store.isAlive(record.id) ? "notResponding" : "interrupted" } };
}

export async function listTasks(store: TaskStore) {
  const tasks = await Promise.all(store.list().map((record) => taskOf(store, record)));
  return [...tasks.filter((task) => isUnderWay(task.state)), ...tasks.filter((task) => !isUnderWay(task.state))];
}

function liveState(socket: string): Promise<Live | undefined> {
  return askHost(socket, { kind: "ping" }).then(
    ({ state, asking = false, jobs = [], schedules = [] }) => {
      const kind = state === "waiting" ? "waiting" : "running";
      return { kind, asking, jobs, schedules };
    },
    () => undefined,
  );
}
