import type { App } from "~/app.ts";
import { openChat } from "~/commands/chat/chat.ts";
import { chooseSchedule, nextShown } from "~/commands/schedules/schedule-picker.ts";
import { visitSchedule } from "~/commands/schedules/schedule-visit.ts";
import { folderShown, removeSchedule, savedSchedules } from "~/commands/schedules/saved-schedules.ts";
import { COMMAND_NAME } from "~/config/name.ts";
import { clean } from "~/console/rendering/clean.ts";
import { flatten } from "~/console/rendering/one-line.ts";

export async function cronCommand(app: App) {
  if (app.terminal.opensScreens) {
    const chosen = await chooseSchedule(app);
    if (chosen) await openChat(app, await visitSchedule(app, chosen));
    return;
  }
  const saved = await savedSchedules(app);
  if (saved.length === 0) process.stdout.write("No schedules\n");
  for (const schedule of saved) {
    const { id, title, when, next } = schedule;
    const at = next.kind === "at" ? new Date(next.at).toISOString() : nextShown(schedule, app.clock.now());
    const row = [id, title, when, at, folderShown(schedule)];
    process.stdout.write(`${row.map((part) => flatten(clean(part))).join("\t")}\n`);
  }
  app.terminal.insteadOfList(`Remove one with ${COMMAND_NAME} cron remove <id>`);
}

export async function removeScheduleCommand(app: App, { id }: { id: string }) {
  const found = (await savedSchedules(app)).find((schedule) => schedule.id === id);
  if (!found) throw new Error(`Unknown schedule: ${id}. See ${COMMAND_NAME} cron.`);
  await removeSchedule(app, found);
  app.terminal.note(`Removed: ${found.title}`);
}
