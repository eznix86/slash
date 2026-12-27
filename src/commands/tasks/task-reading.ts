import type { App } from "~/app.ts";
import { deliveryLines, leftCopy } from "~/commands/tasks/delivery-lines.ts";
import { noteOn } from "~/commands/tasks/task-words.ts";
import { sayUnread } from "~/commands/sessions/unread-line.ts";
import { COMMAND_NAME } from "~/config/name.ts";
import { exchangeStart } from "~/agent/exchange-start.ts";
import { recordedEntries } from "~/agent/recorded-entries.ts";
import { replayRecorded } from "~/agent/transcript/narrate.ts";
import { clean } from "~/console/rendering/clean.ts";
import { askHost } from "~/tasks/protocol.ts";
import { isUnderWay, type Task, taskOf } from "~/tasks/state.ts";
import { showAsProject } from "~/commands/tasks/task-folder.ts";
import type { TaskStore } from "~/tasks/store.ts";

export async function findTask(store: TaskStore, id: number) {
  const record = store.list().find((listed) => listed.id === id);
  if (!record) throw new Error(`Unknown task: ${id}. See ${COMMAND_NAME} tasks.`);
  return taskOf(store, record);
}

export async function printTask(app: App, store: TaskStore, { record, state }: Task) {
  const { terminal } = app;
  const { entries, skipped } = recordedEntries(record.session);
  const from = exchangeStart(entries);
  if (!isUnderWay(state)) store.markSeen(record.id);
  await showAsProject(app.home.directory, record);
  const partial = state.kind === "running" ? await partialOf(store.socketPath(record.socket)) : undefined;
  if (entries.length === 0 && partial === undefined) terminal.showSent(record.title);
  await replayRecorded(entries, terminal, { replaysFrom: from });
  if (partial !== undefined) {
    terminal.answer(clean(partial));
    terminal.endMessage();
  }
  terminal.rest();
  sayUnread(terminal, skipped);
  const delivered = [...(record.delivery ? deliveryLines(record.delivery) : []), ...leftCopy(record, state)];
  for (const line of delivered) terminal.note(line);
  const note = noteOn(state);
  if (note) terminal.note(`Task ${record.id} ${note}`);
}

export async function partialOf(socket: string) {
  try {
    return (await askHost(socket, { kind: "partial" })).answer;
  } catch {
    return undefined;
  }
}
