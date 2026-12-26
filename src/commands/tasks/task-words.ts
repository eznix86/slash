import { COMMAND_NAME } from "~/config/name.ts";
import { clean } from "~/console/rendering/clean.ts";
import { flatten } from "~/console/rendering/one-line.ts";
import type { Answers } from "~/tasks/protocol.ts";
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

export function wentAway({ task, title, notifies }: Answers["background"]) {
  const named = title ? `: ${title}` : "";
  const line = `Task ${task} works in the background${named} · ${COMMAND_NAME} tasks to look`;
  return notifies ? `${line}\nyou get a notification when it is done` : line;
}
