import { type ConversationStatus, countJobs, type JobInfo } from "~/agent/jobs/status.ts";
import { countSchedules, type ScheduleInfo, ticking } from "~/agent/schedules/status.ts";

export type LeftWork = { jobs: readonly JobInfo[]; schedules: readonly ScheduleInfo[] };

export const NO_WORK: LeftWork = { jobs: [], schedules: [] };

export const workIn = ({ jobs, schedules }: ConversationStatus): LeftWork => ({ jobs, schedules: ticking(schedules) });

export const hasWork = ({ jobs, schedules }: LeftWork) => jobs.length + schedules.length > 0;

export function leaveQuestion(key: string, { jobs, schedules }: LeftWork, { canKeep }: { canKeep: boolean }) {
  const stops = jobs.length > 0 ? [`stops ${countJobs(jobs)}`] : [];
  const pauses = schedules.length > 0 ? [`pauses ${countSchedules(schedules.length)}`] : [];
  const them = jobs.length + schedules.length === 1 ? "it" : "them";
  const running = schedules.length > 0 ? " running" : "";
  const keeps = canKeep ? ` · ctrl+b keeps ${them}${running}` : "";
  return `${key} again ${[...stops, ...pauses].join(" and ")}${keeps}`;
}

export function leftBehind(stopped: readonly JobInfo[], paused: readonly ScheduleInfo[]) {
  const jobs = stopped.length > 0 ? [`stopped ${countJobs(stopped)}`] : [];
  const schedules = paused.length > 0 ? [`paused ${countSchedules(paused.length)}`] : [];
  const said = [...jobs, ...schedules].join(" and ");
  return said && said[0]!.toUpperCase() + said.slice(1);
}
