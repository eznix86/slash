import type { App } from "~/app.ts";
import { openChat } from "~/commands/chat/chat.ts";
import { COMMAND_NAME } from "~/config/name.ts";
import { chooseTask } from "~/commands/tasks/task-picker.ts";
import { findTask, printTask } from "~/commands/tasks/task-reading.ts";
import { visitFor } from "~/commands/tasks/task-visit.ts";
import { stateName } from "~/commands/tasks/task-words.ts";
import { clean } from "~/console/rendering/clean.ts";
import { flatten } from "~/console/rendering/one-line.ts";
import { isUnderWay, listTasks } from "~/tasks/state.ts";
import { stopTask } from "~/tasks/stop.ts";
import { openTaskStore } from "~/tasks/store.ts";
import { inWords, shownTitles } from "~/commands/tasks/title.ts";

export async function tasksCommand(app: App) {
  if (app.terminal.opensScreens) {
    const chosen = await chooseTask(app);
    if (chosen) await openChat(app, await visitFor(app, chosen));
    return;
  }
  const tasks = await listTasks(openTaskStore(app.home));
  if (tasks.length === 0) process.stdout.write("No tasks\n");
  const titles = shownTitles(tasks.map((task) => task.record));
  for (const [place, { record, state }] of tasks.entries()) {
    const at = new Date(record.startedAt).toISOString();
    const row = [record.id, stateName(state), at, record.folder, inWords(titles[place]!)];
    process.stdout.write(`${row.map((part) => flatten(clean(String(part)))).join("\t")}\n`);
  }
  app.terminal.insteadOfList(
    `Read one with ${COMMAND_NAME} tasks read <n>, stop it with ${COMMAND_NAME} tasks stop <n>`,
  );
}

export async function readTaskCommand(app: App, { id }: { id: number }) {
  const store = openTaskStore(app.home);
  await printTask(app, store, await findTask(store, id));
}

export async function stopTaskCommand(app: App, { id }: { id: number }) {
  const store = openTaskStore(app.home);
  const { record, state } = await findTask(store, id);
  if (!isUnderWay(state)) return app.terminal.note(`Task ${id} is not running: ${stateName(state)}`);
  await stopTask(store, record);
  const after = await findTask(store, id);
  const stopped = after.state.kind === "stopped";
  app.terminal.note(stopped ? `Task ${id} stopped` : `Task ${id} was not stopped: ${stateName(after.state)}`);
}
