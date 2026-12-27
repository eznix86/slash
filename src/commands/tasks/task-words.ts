import { COMMAND_NAME } from "~/config/name.ts";
import { clean } from "~/console/rendering/clean.ts";
import { cut } from "~/console/rendering/cut.ts";
import { flatten, oneLine } from "~/console/rendering/one-line.ts";
import type { Answers, WorksIn } from "~/tasks/protocol.ts";
import type { TaskState } from "~/tasks/state.ts";

export function stateName({ kind }: Pick<TaskState, "kind">) {
  if (kind === "waiting") return "waiting for you";
  return kind === "notResponding" ? "not responding" : kind;
}

export function noteOn(state: TaskState) {
  switch (state.kind) {
    case "finished":
      return undefined;
    case "failed":
      return `failed: ${flatten(clean(state.reason))}`;
    case "running":
      return "is still running";
    case "waiting":
      return "is waiting for you";
    case "notResponding":
      return "does not respond";
    case "stopped":
      return "was stopped";
    case "interrupted":
      return "was interrupted before it ended";
    default:
      return state satisfies never;
  }
}

export const NO_TASKS = `No tasks. Start one with ${COMMAND_NAME} b <prompt>.`;

const LONGEST_TITLE = 60;
const WHERE = { copy: "in its own copy of the project", folder: "in this folder" } satisfies Record<WorksIn, string>;

export function wentAway({ task, title, notifies }: Answers["background"], worksIn?: WorksIn) {
  const where = worksIn ? WHERE[worksIn] : "in the background";
  const named = title ? `: ${cut(oneLine(clean(title)), LONGEST_TITLE)}` : "";
  const line = `Task ${task} works ${where}${named} · ${COMMAND_NAME} tasks to look`;
  return notifies ? `${line}\nyou get a notification when it is done` : line;
}
