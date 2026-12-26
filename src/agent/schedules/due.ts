import type { SubmissionId, Tx } from "@earendil-works/pi-durable";
import type { Run, Schedule, Schedules } from "~/agent/schedules/store.ts";
import { instantOf, nextAfter } from "~/agent/schedules/when.ts";

export const MOST_FAILURES = 5;
export const RECHECK_MS = 60_000;

export type Fired = { schedule: Schedule; due: number };

export type RunOutcome = "answered" | "failed" | "aborted";

export function dueAt({ state }: Schedule) {
  switch (state.kind) {
    case "active":
      return state.next;
    case "sent":
    case "undelivered":
      return state.due;
    case "failedOut":
      return undefined;
    default:
      return state satisfies never;
  }
}

function ringAt({ state }: Schedule) {
  switch (state.kind) {
    case "active":
      return state.next;
    case "undelivered":
      return state.retry;
    case "sent":
    case "failedOut":
      return undefined;
    default:
      return state satisfies never;
  }
}

export function fire(schedule: Schedule, now: number): Fired {
  const due = dueAt(schedule)!;
  const fired = { schedule: { ...schedule }, due };
  const upcoming = nextAfter(schedule.when, now);
  schedule.state = upcoming === undefined ? { kind: "sent", due } : { kind: "active", next: upcoming };
  return fired;
}

export function takeDue(doc: Schedules, now: number) {
  const fired: Fired[] = [];
  for (const schedule of doc.schedules) {
    if (schedule.state.kind === "active" && schedule.when.kind === "once") {
      schedule.state.next = instantOf(schedule.when.at);
    }
    const at = ringAt(schedule);
    if (at === undefined) continue;
    if (at > now) {
      const { state, when } = schedule;
      if (state.kind === "active") state.next = nextAfter(when, now) ?? state.next;
      continue;
    }
    const isStillWorking = doc.runs.some((run) => run.schedule === schedule.id);
    const one = fire(schedule, now);
    if (!isStillWorking) fired.push(one);
  }
  return fired;
}

export function dropRun(doc: Schedules, submission: SubmissionId, retry: number) {
  for (const run of doc.runs.filter((one) => one.submission === submission)) {
    const schedule = doc.schedules.find((one) => one.id === run.schedule);
    if (schedule && schedule.state.kind !== "failedOut") {
      schedule.state = { kind: "undelivered", due: run.due, retry };
    }
  }
  doc.runs = doc.runs.filter((one) => one.submission !== submission);
}

export async function recallDropped(tx: Tx, doc: Schedules, now: number) {
  for (const submission of new Set(doc.runs.map((run) => run.submission))) {
    const sent = await tx.submission(submission);
    if (sent?.status === "unanswered" && sent.entry === undefined) dropRun(doc, submission, now + RECHECK_MS);
  }
}

export function settleRun(doc: Schedules, submission: SubmissionId, outcome: RunOutcome) {
  const runs = doc.runs.filter((one) => one.submission === submission);
  doc.runs = doc.runs.filter((one) => one.submission !== submission);
  const delivered = new Set(runs.map((one) => one.schedule));
  doc.schedules = doc.schedules.filter((one) => one.state.kind !== "sent" || !delivered.has(one.id));
  return runs.flatMap((run) => settleOne(doc, run, outcome));
}

function settleOne(doc: Schedules, run: Run, outcome: RunOutcome) {
  const schedule = doc.schedules.find((one) => one.id === run.schedule);
  switch (outcome) {
    case "aborted":
      return [];
    case "answered":
      if (schedule) schedule.failures = 0;
      return [];
    case "failed": {
      const lines = [`● ${run.title} · failed`];
      if (schedule && ++schedule.failures >= MOST_FAILURES) {
        schedule.state = { kind: "failedOut" };
        lines.push(`● ${run.title} · paused after ${MOST_FAILURES} failures`);
      }
      return lines;
    }
  }
}

export function delayToNext({ schedules }: Schedules, now: number) {
  const times = schedules.flatMap((schedule) => ringAt(schedule) ?? []);
  return times.length === 0 ? undefined : Math.max(0, Math.min(RECHECK_MS, Math.min(...times) - now));
}
