import { defineDoc, type TaskId, type Tx, type ConversationId, type SubmissionId } from "@earendil-works/pi-durable";
import type { Current } from "~/agent/machines/current.ts";
import { clean } from "~/console/rendering/clean.ts";
import { cut } from "~/console/rendering/cut.ts";
import { flatten } from "~/console/rendering/one-line.ts";

const LONGEST_TITLE = 60;

export const titled = (text: string) => cut(flatten(clean(text)), LONGEST_TITLE);

export type Stopper = "agent" | "user" | "leave" | "end";

export type Ending = End & { found?: string };

type End =
  | { kind: "exited"; code: number; leftProcesses?: boolean; fullOutput?: string }
  | { kind: "timedOut"; fullOutput?: string }
  | { kind: "reported"; report: string }
  | { kind: "failed"; reason: string; fullOutput?: string }
  | { kind: "stopped"; by: Stopper }
  | { kind: "interrupted" };

export type Job = {
  id: number;
  task: TaskId;
  title: string;
  startedAt: number;
  stop?: Stopper;
  machine?: Current;
  state: { kind: "running" } | { kind: "ended"; at: number; how: Ending; isTold: boolean; notice?: SubmissionId };
} & ({ kind: "command"; command: string; isEndless: boolean } | { kind: "agent"; call: TaskId });

export type Jobs = { next: number; jobs: Job[]; slots: TaskId[] };

const KEPT_ENDED = 20;

export const JobsDoc = defineDoc<Jobs>({
  kind: "slash.background",
  version: 1,
  scope: "conversation",
  history: "latest",
  fork: "initial",
  initial: () => ({ next: 1, jobs: [], slots: [] }),
  checkpointWhen: () => true,
});

export const jobsOf = (tx: Tx, conversation: ConversationId) => tx.doc(JobsDoc, conversation);

export const isPending = (job: Job) => job.state.kind === "running" || !job.state.isTold;

export function endJob(job: Job, how: Ending, at: number) {
  if (job.state.kind === "ended") return;
  const isTold = how.kind === "stopped" && how.by === "agent";
  job.state = { kind: "ended", at, how, isTold };
}

export function forgetOld(doc: Jobs) {
  const told = doc.jobs.filter((job) => job.state.kind === "ended" && job.state.isTold && !job.state.notice);
  const forgotten = new Set(told.slice(0, Math.max(0, told.length - KEPT_ENDED)).map((job) => job.id));
  if (forgotten.size > 0) doc.jobs = doc.jobs.filter((job) => !forgotten.has(job.id));
}
