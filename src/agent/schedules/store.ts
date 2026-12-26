import { type ConversationId, defineDoc, type SubmissionId, type TaskId, type Tx } from "@earendil-works/pi-durable";
import type { Current } from "~/agent/machines/current.ts";
import type { When } from "~/agent/schedules/when.ts";

export type ScheduleState =
  | { kind: "active"; next: number }
  | { kind: "sent"; due: number }
  | { kind: "undelivered"; due: number; retry: number }
  | { kind: "failedOut" };

export type Schedule = {
  id: string;
  call: TaskId;
  title: string;
  prompt: string;
  when: When;
  state: ScheduleState;
  failures: number;
  machine?: Current;
};

export type Run = { schedule: string; title: string; due: number; submission: SubmissionId };

export type Schedules = { isTicking: boolean; schedules: Schedule[]; runs: Run[] };

export const SchedulesDoc = defineDoc<Schedules>({
  kind: "slash.schedules",
  version: 1,
  scope: "conversation",
  history: "latest",
  fork: "initial",
  initial: () => ({ isTicking: false, schedules: [], runs: [] }),
  checkpointWhen: () => true,
});

export const schedulesOf = (tx: Tx, conversation: ConversationId) => tx.doc(SchedulesDoc, conversation);
