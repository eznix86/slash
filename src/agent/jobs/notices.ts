import type { ConversationHandle, SubmissionDraft, Tx } from "@earendil-works/pi-durable";
import { type Ending, forgetOld, type Job, jobsOf } from "~/agent/jobs/jobs.ts";
import type { JobLogs } from "~/agent/jobs/logs.ts";
import type { TurnPlace } from "~/agent/machines/current.ts";
import { elapsed } from "~/console/measurements.ts";

export const WAKING_NOTICE = "slash.notice";
export const QUIET_NOTICE = "slash.note";
export const SCHEDULE_NOTE = "slash.schedule-note";

const NOTICE_KINDS = [WAKING_NOTICE, QUIET_NOTICE, SCHEDULE_NOTE];

export const TAIL_OF_A_NOTICE = { lines: 20, characters: 4000 };

export type Notice = { lines: string[]; text: string; places?: TurnPlace[] };

const dataOf = ({ lines, places }: Notice) => ({ lines, ...(places && { places }) });

const LEFT_PROCESSES = "It left processes running, which were stopped. Run the command without &.";

export const FROM_THE_PROGRAM = "[A message from the program, not from the user]";

const contentOf = ({ text }: Notice) => `${FROM_THE_PROGRAM}\n${text}`;

export function wakingNotice(notice: Notice) {
  return {
    type: "input",
    content: contentOf(notice),
    whenBusy: "steer",
    entry: { kind: WAKING_NOTICE, data: dataOf(notice) },
  } satisfies SubmissionDraft;
}

export function quietNotice(notice: Notice, kind = QUIET_NOTICE) {
  const message = { role: "user" as const, content: contentOf(notice), timestamp: Date.now() };
  return {
    type: "write",
    entry: { kind, data: dataOf(notice), model: [message] },
  } satisfies SubmissionDraft;
}

export function noticeLines(entry: { kind: string; data?: unknown }) {
  if (!NOTICE_KINDS.includes(entry.kind)) return undefined;
  return (entry.data as { lines: string[] }).lines;
}

export function noticePlacesOf(entry: { kind: string; data?: unknown }) {
  if (!NOTICE_KINDS.includes(entry.kind)) return [];
  return (entry.data as { places?: TurnPlace[] }).places ?? [];
}

async function recallDropped(tx: Tx, jobs: Job[]) {
  for (const job of jobs) {
    if (job.state.kind !== "ended" || job.state.notice === undefined) continue;
    const sent = await tx.submission(job.state.notice);
    if (sent?.status === "queued") continue;
    if (sent?.status === "unanswered" && sent.entry === undefined) job.state.isTold = false;
    else delete job.state.notice;
  }
}

export type Telling = { only: "dropped" | "everything" };

export async function tellEndings(
  tx: Tx,
  conversation: ConversationHandle,
  logs: JobLogs,
  { only }: Telling = { only: "everything" },
) {
  const doc = await jobsOf(tx, conversation.id);
  await recallDropped(tx, doc.jobs);
  const untold = doc.jobs.filter(
    (job) =>
      job.state.kind === "ended" && !job.state.isTold && (only === "everything" || job.state.notice !== undefined),
  );
  if (untold.length === 0) return;
  const reports = untold.map((job) => reportOn(job, logs));
  const notice = {
    lines: reports.map((report) => report.line),
    text: reports.map((report) => report.text).join("\n\n"),
    places: untold.map(({ machine }) => (machine ? { ...machine } : null)),
  };
  const wakes = untold.some(
    (job) => job.state.kind === "ended" && job.state.notice === undefined && isNews(job.state.how),
  );
  const sent = await conversation.admit(tx, wakes ? wakingNotice(notice) : quietNotice(notice));
  for (const job of untold) {
    if (job.state.kind !== "ended") continue;
    job.state.isTold = true;
    if (wakes) job.state.notice = sent;
    else delete job.state.notice;
  }
  forgetOld(doc);
}

function isNews(how: Ending) {
  return how.kind !== "stopped" && how.kind !== "interrupted";
}

export function ageOf(job: Job) {
  return elapsed(job.startedAt, job.state.kind === "ended" ? job.state.at : Date.now());
}

export function outcomeOf(how: Ending) {
  switch (how.kind) {
    case "exited":
      return `ended · exit ${how.code}`;
    case "timedOut":
      return "ended · timed out";
    case "reported":
      return "ended";
    case "failed":
      return `ended · failed: ${how.reason}`;
    case "stopped":
      return how.by === "end" ? "stopped at the end of the run" : "stopped";
    case "interrupted":
      return "interrupted";
    default:
      return how satisfies never;
  }
}

function reportOn(job: Job, logs: JobLogs) {
  if (job.state.kind !== "ended") throw new Error(`Job ${job.id} has not ended`);
  const { how } = job.state;
  const isTimed = isNews(how);
  const line = `● ${job.title} ${outcomeOf(how)}${isTimed ? ` · ${ageOf(job)}` : ""}`;
  const what = job.kind === "command" ? `command ${job.id} \`${job.command}\`` : `subagent ${job.id} "${job.title}"`;
  const there = job.machine ? ` It ran on ${job.machine.name}.` : "";
  const head = `Background ${what} ${outcomeOf(how)} after ${ageOf(job)}.${there}`;
  const left = how.kind === "exited" && how.leftProcesses ? [LEFT_PROCESSES] : [];
  return { line, text: [head, ...left, ...bodyOf(job, how, logs), ...fullOutputOf(job, how)].join("\n") };
}

function fullOutputOf({ machine }: Job, how: Ending) {
  if (!("fullOutput" in how) || how.fullOutput === undefined) return [];
  return [`Full output: ${how.fullOutput}${machine ? " (a file on this computer)" : ""}`];
}

function bodyOf(job: Job, how: Ending, logs: JobLogs) {
  if (how.kind === "reported") return ["Its report:", how.report];
  if (job.kind !== "command") return [];
  const output = logs.tail(job.id, TAIL_OF_A_NOTICE);
  return output ? ["Last lines of its output:", output] : ["It wrote no output."];
}
