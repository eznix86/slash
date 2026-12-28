import type { JobInfo } from "~/agent/jobs/status.ts";
import type { ScheduleInfo } from "~/agent/schedules/status.ts";
import { clockTime } from "~/agent/schedules/when.ts";
import { stateName } from "~/commands/tasks/task-words.ts";
import { underHome } from "~/config/home.ts";
import { elapsed, formatCost } from "~/console/measurements.ts";
import type { RowTarget, TaskRow } from "~/console/prompts/task-list.ts";
import { clean } from "~/console/rendering/clean.ts";
import { mayHoldChanges } from "~/tasks/record.ts";
import { isAsking, isUnderWay, jobsIn, schedulesIn, type Task, type TaskState } from "~/tasks/state.ts";
import { type ShownTitle, shownTitles } from "~/commands/tasks/title.ts";

type Status = Pick<TaskRow, "status" | "keeps">;

export function taskRows(tasks: readonly Task[], now: number): TaskRow[] {
  return taskGroups(tasks, now).flat();
}

export function taskGroups(tasks: readonly Task[], now: number, describe: (task: Task) => Status = described) {
  const titles = shownTitles(tasks.map((task) => task.record));
  return tasks.map((task, at): TaskRow[] => {
    const { id } = task.record;
    return [
      rowOf(task, titles[at]!, describe(task)),
      ...jobsIn(task.state).map((job) => jobRow(id, job)),
      ...schedulesIn(task.state).map((schedule) => scheduleRow(id, schedule, now)),
    ];
  });
}

function jobRow(task: number, { id, kind, title, startedAt }: JobInfo): TaskRow {
  const status = `${kind} · running ${inMinutes(startedAt)}`;
  const target: RowTarget =
    kind === "terminal" ? { kind, task, job: id, isHere: false } : { kind: "job", task, job: id };
  return { target, title: clean(title), status, state: "under" };
}

export function scheduleRow(task: number, { id, title, next }: ScheduleInfo, now: number): TaskRow {
  const status = `schedule · next ${clockTime(next, now)}`;
  return { target: { kind: "schedule", task, schedule: id }, title: clean(title), status, state: "under" };
}

function described({ record, state }: Task): Status {
  const cost = "figures" in state ? formatCost(state.figures?.cost) : undefined;
  const by = record.startedBy ? " · agent" : "";
  const named = isAsking(state) ? "waits for you" : `${stateName(state)}${when(record.startedAt, state)}`;
  const status = `${named}${by} · ${underHome(record.folder)}`;
  return { status: cost ? `${status} · ${cost}` : status };
}

function rowOf({ record, state }: Task, shown: ShownTitle, status: Status): TaskRow {
  return {
    target: { kind: "task", id: record.id },
    ...shown,
    ...status,
    state: stateOfRow(state),
    ...(!isUnderWay(state) && mayHoldChanges(record) && { losesChanges: true }),
  };
}

function stateOfRow(state: TaskState): TaskRow["state"] {
  if (!isUnderWay(state)) return "ended";
  return state.kind === "notResponding" ? "silent" : "open";
}

export const inMinutes = (startedAt: number) => elapsed(startedAt).replace(/ \d\ds$/, "");

function when(startedAt: number, state: TaskState) {
  switch (state.kind) {
    case "running":
      return ` ${inMinutes(startedAt)}`;
    case "finished":
    case "failed":
    case "stopped":
      return ` ${new Date(state.at).toTimeString().slice(0, 5)}`;
    case "waiting":
    case "notResponding":
    case "interrupted":
      return "";
    default:
      return state satisfies never;
  }
}
