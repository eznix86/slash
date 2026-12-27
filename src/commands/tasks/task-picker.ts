import type { App } from "~/app.ts";
import { screenChanges } from "~/commands/screen-changes.ts";
import { carryOut, type Listed, stopOrRemove } from "~/commands/tasks/task-actions.ts";
import { taskRows } from "~/commands/tasks/task-rows.ts";
import { NO_TASKS } from "~/commands/tasks/task-words.ts";
import type { TaskChoice } from "~/commands/tasks/task-visit.ts";
import type { RowTarget } from "~/console/prompts/task-list.ts";
import { describeFailure } from "~/support/interrupt.ts";
import { listTasks } from "~/tasks/state.ts";
import { openTaskStore } from "~/tasks/store.ts";

const REFRESH_MS = 1000;

export async function chooseTask(app: App): Promise<TaskChoice | undefined> {
  const store = openTaskStore(app.home);
  let tasks = await listTasks(store);
  if (tasks.length === 0) return void app.terminal.note(NO_TASKS);
  const listed: Listed = { store, tasks: () => tasks };
  let refused: string | undefined;
  let unread: string | undefined;
  const changes = screenChanges();

  function update(change: () => Promise<unknown>) {
    changes.add(
      async () => {
        await change();
        tasks = await listTasks(store);
        unread = undefined;
      },
      (error) => (unread = describeFailure(error)),
    );
  }

  function refresh() {
    if (changes.isIdle()) update(async () => {});
  }

  function confirm(target: RowTarget) {
    update(async () => {
      refused = undefined;
      await stopOrRemove(listed, target).catch((error: unknown) => void (refused = describeFailure(error)));
    });
  }

  let refreshing: Timer | undefined;
  const answer = await app.terminal
    .listTasks(
      {
        title: "Tasks",
        empty: NO_TASKS,
        rows: () => tasks.flatMap((task) => taskRows(task, app.clock.now())),
        problem: () => refused ?? unread,
        confirm,
      },
      (paint) => {
        changes.paintWith(paint);
        refreshing = setInterval(refresh, REFRESH_MS);
      },
    )
    .finally(() => {
      clearInterval(refreshing);
      return changes.close();
    });
  if (answer.kind === "closed") return undefined;
  return carryOut(app, listed, answer);
}
