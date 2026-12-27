import type { App } from "~/app.ts";
import type { SavedSchedule } from "~/commands/schedules/saved-schedules.ts";
import type { Visit } from "~/commands/chat/stay.ts";
import { visitSession } from "~/commands/tasks/task-visit.ts";
import { underHome } from "~/config/home.ts";
import { COMMAND_NAME } from "~/config/name.ts";
import { openTaskStore } from "~/tasks/store.ts";

export async function visitSchedule(app: App, { id, session, place, folder }: SavedSchedule): Promise<Visit> {
  const store = openTaskStore(app.home);
  const task = store.list().find((record) => record.session === session && !record.end && store.isAlive(record.id));
  if (task) return { kind: "task", record: task };
  return visitSession(app, place, session, {
    enter() {
      if (place === "global" || folder === undefined) return;
      try {
        process.chdir(folder);
      } catch {
        throw new Error(
          `The folder of this schedule is gone: ${underHome(folder)}. Remove it with ${COMMAND_NAME} cron remove ${id}.`,
        );
      }
    },
  });
}
