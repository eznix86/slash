import { stateName } from "~/commands/tasks/task-words.ts";
import { COMMAND_NAME } from "~/config/name.ts";
import { blockedLine } from "~/console/blocked-line.ts";
import type { Home } from "~/config/home.ts";
import { clean } from "~/console/rendering/clean.ts";
import { cut } from "~/console/rendering/cut.ts";
import { oneLine } from "~/console/rendering/one-line.ts";
import type { Terminal } from "~/console/terminal.ts";
import { describeFailure } from "~/support/interrupt.ts";
import type { TaskRecord } from "~/tasks/record.ts";
import { openTaskStore, type TaskStore } from "~/tasks/store.ts";
import { taskTitle } from "~/commands/tasks/title.ts";

const MOST_LINES = 3;
const LONGEST_TITLE = 60;

export function announceEnded(home: Home, terminal: Terminal) {
  try {
    const store = openTaskStore(home);
    const lines = store
      .list()
      .reverse()
      .flatMap((record) => newsOf(store, record) ?? []);
    for (const { line, blocked, notRun } of lines.slice(0, MOST_LINES)) {
      terminal.note(line);
      if (blocked) terminal.showNotice([blockedLine({ blocked, notRun }, `${COMMAND_NAME} blocked`)]);
    }
    if (lines.length > MOST_LINES) terminal.note(`and ${lines.length - MOST_LINES} more`);
  } catch (error) {
    terminal.warn(describeFailure(error));
  }
}

function newsOf(store: TaskStore, { id, announces }: TaskRecord) {
  if (!announces || store.isSeen(id)) return undefined;
  const isAlive = store.isAlive(id);
  const record = store.read(id);
  if (!record || (!record.end && isAlive)) return undefined;
  if (!store.markSeen(id) || record.end?.kind === "stopped") return undefined;
  const how = stateName(record.end ?? { kind: "interrupted" });
  const line = `Task ${id} ${how}: ${cut(oneLine(clean(taskTitle(record))), LONGEST_TITLE)} · ${COMMAND_NAME} tasks`;
  return { line, blocked: record.end?.figures?.blocked, notRun: record.end?.figures?.notRun };
}
