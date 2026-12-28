import { basename } from "node:path";
import type { ScheduleRun } from "~/agent/schedules/schedules.ts";
import { clean } from "~/console/rendering/clean.ts";
import { cut } from "~/console/rendering/cut.ts";
import { isGlobalSession } from "~/sessions/place.ts";
import type { Alert } from "~/support/alert.ts";
import { taskTitle, type Titled } from "~/commands/tasks/title.ts";

const LONGEST_LINE = 100;

export type Subject = Titled & { folder: string };

type Place = Pick<Subject, "session" | "folder">;

const placeOf = ({ session, folder }: Place) => (isGlobalSession(session) ? "global" : basename(folder) || folder);

const alertOf = (title: string, state: string, after: string): Alert => ({
  title: cut(clean(title), LONGEST_LINE),
  line: cut(clean(`${state} · ${after}`), LONGEST_LINE),
});

const aboutTask = (subject: Subject, state: string, after = placeOf(subject)) =>
  alertOf(taskTitle(subject), state, after);

const ENDED = { finished: "Finished", failed: "Failed" } as const;

export const endedTaskAlert = (subject: Subject, how: keyof typeof ENDED, said?: string) =>
  aboutTask(subject, ENDED[how], said || undefined);

export const waitingTaskAlert = (subject: Subject) => aboutTask(subject, "Waits for its next schedule");

export const askingTaskAlert = (subject: Subject) => aboutTask(subject, "Waits for you");

export const foregroundAlert = (how: keyof typeof ENDED, subject: Subject) => aboutTask(subject, ENDED[how]);

export const scheduleAlert = ({ title, failed }: ScheduleRun, place: Place) =>
  alertOf(title, `Scheduled run ${failed ? "failed" : "finished"}`, placeOf(place));
