import type { ScheduleRun } from "~/agent/schedules/schedules.ts";
import { COMMAND_NAME } from "~/config/name.ts";
import { clean } from "~/console/rendering/clean.ts";
import { cut } from "~/console/rendering/cut.ts";
import type { Alert } from "~/support/alert.ts";

const LONGEST_LINE = 100;

const alertOf = (what: string, title: string): Alert => ({
  title: `${COMMAND_NAME} ${what}`,
  line: cut(clean(title), LONGEST_LINE),
});

export const endedTaskAlert = (id: number, how: "finished" | "failed", title: string) =>
  alertOf(`task ${id} ${how}`, title);

export const waitingTaskAlert = (id: number, title: string) => alertOf(`task ${id} waits for its next schedule`, title);

export const askingTaskAlert = (id: number, title: string) => alertOf(`task ${id} waits for you`, title);

export const foregroundAlert = (how: "finished" | "failed", prompt: string) => alertOf(`run ${how}`, prompt);

export const scheduleAlert = ({ title, failed }: ScheduleRun) =>
  alertOf(`scheduled run ${failed ? "failed" : "finished"}`, title);
