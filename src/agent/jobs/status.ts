import type { EntryId } from "@earendil-works/pi-durable";
import type { Job } from "~/agent/jobs/jobs.ts";
import type { ScheduleStatus } from "~/agent/schedules/status.ts";
import { counted } from "~/support/counted.ts";

export type JobInfo = {
  id: number;
  kind: "command" | "agent" | "terminal";
  title: string;
  startedAt: number;
  isEndless: boolean;
  command?: string;
};

export type ConversationStatus = {
  jobs: JobInfo[];
  isRunning: boolean;
  isTelling: boolean;
  schedules: ScheduleStatus;
  noticed?: EntryId;
  noted?: EntryId;
  answered?: EntryId;
  machine?: string;
};

export function infoOf(job: Job): JobInfo {
  const { id, kind, title, startedAt } = job;
  if (job.kind === "agent") return { id, kind, title, startedAt, isEndless: false };
  return { id, kind, title, startedAt, isEndless: job.isEndless, command: job.command };
}

export type Endless = "waitedFor" | "leftOut";

export function awaited({ jobs }: ConversationStatus, endless: Endless) {
  return endless === "waitedFor" ? jobs : jobs.filter((job) => !job.isEndless);
}

export function isQuiet(status: ConversationStatus, endless: Endless) {
  return !status.isRunning && !status.isTelling && awaited(status, endless).length === 0;
}

export function countJobs(jobs: readonly Pick<JobInfo, "kind">[]) {
  const counting = (kind: JobInfo["kind"]) => {
    const count = jobs.filter((job) => job.kind === kind).length;
    return count === 0 ? [] : [counted(count, kind)];
  };
  return [...counting("command"), ...counting("agent"), ...counting("terminal")].join(" and ");
}
