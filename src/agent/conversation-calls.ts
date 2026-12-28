import type { ModelThinkingLevel } from "@earendil-works/pi-ai";
import { isCompactionOutcome, isCompactionRequest, isCompactionSize } from "~/agent/compaction-outcome.ts";
import type {
  Conversation,
  EntryId,
  Exchange,
  MessageId,
  QueuedMessage,
  RunFailure,
  Settlement,
  Stopped,
} from "~/agent/conversation.ts";
import type { Moved } from "~/agent/jobs/front-commands.ts";
import type { Stopper } from "~/agent/jobs/jobs.ts";
import type { SubagentInfo, SubagentSteps } from "~/agent/subagents/running.ts";
import type { ConversationStatus, JobInfo } from "~/agent/jobs/status.ts";
import type { ScheduleInfo } from "~/agent/schedules/status.ts";
import { isVisitFrame, isVisitStep, type VisitStep } from "~/agent/terminals/visit.ts";
import type { ConversationFigures } from "~/console/measurements.ts";
import { isRecord, isNumber, isOptionalNumber, isOptionalText, isText } from "~/support/guards.ts";
import { isQuestions, isReply, type Reply } from "~/support/question.ts";
import { isChangedFiles } from "~/undo/changed-files.ts";

type Request = (...args: never[]) => Promise<unknown>;

export type CallName = {
  [Name in keyof Conversation]: Name extends "watch" ? never : Conversation[Name] extends Request ? Name : never;
}[keyof Conversation] &
  string;

type Check<T> = (value: unknown) => value is T;

type Description<Name extends CallName> = {
  takes: (args: unknown[]) => args is Parameters<Conversation[Name]>;
  gives: Check<Awaited<ReturnType<Conversation[Name]>>>;
};

export type Call = { name: CallName; args: unknown[] };

const isMessageId = (value: unknown): value is MessageId => Number.isSafeInteger(value);
const isNothing = (value: unknown): value is void => value === undefined || value === null;

const optional =
  <T>(check: Check<T>) =>
  (value: unknown): value is T | undefined =>
    isNothing(value) || check(value);

const none = (args: unknown[]): args is [] => args.length === 0;

const one =
  <T>(check: Check<T>) =>
  (args: unknown[]): args is [T] =>
    args.length === 1 && check(args[0]);

const isRanEnd = (value: unknown) =>
  isRecord(value) &&
  (value.kind === "stopped" ||
    (value.kind === "exited" && isNumber(value.code)) ||
    (value.kind === "signalled" && isText(value.signal)));

export const isRan = (value: unknown) =>
  isRecord(value) &&
  [value.id, value.command, value.output].every(isText) &&
  isNumber(value.milliseconds) &&
  isRanEnd(value.end);

const isMessage = (value: unknown): value is Parameters<Conversation["submit"]>[0] =>
  isRecord(value) &&
  isText(value.text) &&
  (value.delivery === "record"
    ? isRan(value.ran)
    : ["prompt", "steer", "followUp"].includes(value.delivery as string) &&
      (value.ran === undefined || isRan(value.ran)));

const isThinkingLevel = (value: unknown): value is ModelThinkingLevel => isText(value);

const isSettlement = (value: unknown): value is Settlement =>
  isRecord(value) &&
  (value.kind === "answered" ||
    ((value.kind === "unanswered" || value.kind === "dropped") &&
      isText(value.reason) &&
      isOptionalText(value.detail)));

const isQueued = (value: unknown): value is QueuedMessage[] =>
  Array.isArray(value) && value.every((item) => isRecord(item) && isMessageId(item.id) && isText(item.text));

const isMoved = (value: unknown): value is Moved =>
  value === "nothingQueued" || value === "waits" || value === "full" || value === "sent";

const isStopped = (value: unknown): value is Stopped =>
  isRecord(value) && [value.commands, value.subagents, value.settling].every(isNumber);

const isRunFailure = (value: unknown): value is RunFailure =>
  isRecord(value) && isText(value.reason) && isOptionalText(value.detail);

const isExchange = (value: unknown): value is Exchange =>
  isRecord(value) && isText(value.sent) && isOptionalText(value.answer);

const isStopper = (value: unknown): value is Stopper =>
  value === "agent" || value === "user" || value === "leave" || value === "end";

const isJob = (value: unknown): value is JobInfo =>
  isRecord(value) &&
  typeof value.id === "number" &&
  (value.kind === "command" || value.kind === "agent" || value.kind === "terminal") &&
  isText(value.title) &&
  typeof value.startedAt === "number" &&
  typeof value.isEndless === "boolean" &&
  isOptionalText(value.command);

export const isJobs = (value: unknown): value is JobInfo[] => Array.isArray(value) && value.every(isJob);

const isScheduleInfo = (value: unknown) =>
  isRecord(value) && [value.id, value.title, value.prompt, value.when].every(isText) && isNumber(value.next);

export const isSchedules = (value: unknown): value is ScheduleInfo[] =>
  Array.isArray(value) && value.every(isScheduleInfo);

const isScheduleStatus = (value: unknown) =>
  isRecord(value) && typeof value.isTicking === "boolean" && isSchedules(value.active);

const isStatus = (value: unknown): value is ConversationStatus =>
  isRecord(value) &&
  isJobs(value.jobs) &&
  typeof value.isRunning === "boolean" &&
  typeof value.isTelling === "boolean" &&
  isScheduleStatus(value.schedules) &&
  isOptionalNumber(value.noticed) &&
  isOptionalNumber(value.noted) &&
  isOptionalNumber(value.answered) &&
  isOptionalText(value.machine);

const statusAfter = (args: unknown[]): args is [after?: string] => none(args) || one(isText)(args);

const stopping = (args: unknown[]): args is [by: Stopper, job?: number] =>
  args.length >= 1 && args.length <= 2 && isStopper(args[0]) && isOptionalNumber(args[1]);

const visiting = (args: unknown[]): args is [job: number, step: VisitStep] =>
  args.length === 2 && isNumber(args[0]) && isVisitStep(args[1]);

const isFigures = (value: unknown): value is ConversationFigures =>
  isRecord(value) &&
  [
    value.tokens,
    value.contextWindow,
    value.cacheShare,
    value.cost,
    value.blocked,
    value.blockedInAll,
    value.notRun,
    value.notRunInAll,
  ].every(isOptionalNumber) &&
  (value.measured === undefined || isRecord(value.measured));

export function readCard({ changed, ...figures }: ConversationFigures): ConversationFigures {
  return isChangedFiles(changed) ? { ...figures, changed } : figures;
}

const answering = (args: unknown[]): args is [question: number, reply: Reply] =>
  args.length === 2 && isNumber(args[0]) && isReply(args[1]);

const entries = (args: unknown[]): args is [from: EntryId, to: EntryId] => args.length === 2 && args.every(isNumber);

const isActivity = (value: unknown) =>
  value === undefined ||
  (isRecord(value) && isText(value.tool) && isText(value.target) && typeof value.isDone === "boolean");

const isSubagents = (value: unknown): value is SubagentInfo[] =>
  Array.isArray(value) &&
  value.every(
    (one) =>
      isRecord(one) &&
      (one.kind === "explore" || one.kind === "worker") &&
      [one.title, one.model].every(isText) &&
      [one.id, one.startedAt].every(isNumber) &&
      typeof one.isWaiting === "boolean",
  );

const isSubagentSteps = (value: unknown): value is SubagentSteps[] =>
  Array.isArray(value) &&
  value.every((one) => isRecord(one) && [one.id, one.steps].every(isNumber) && isActivity(one.activity));

export const CALLS = {
  subagents: { takes: none, gives: isSubagents },
  subagentSteps: { takes: none, gives: isSubagentSteps },
  stopSubagent: { takes: one(isNumber), gives: isNothing },
  submit: { takes: one(isMessage), gives: isMessageId },
  settled: { takes: one(isMessageId), gives: isSettlement },
  queued: { takes: none, gives: isQueued },
  moveCommands: { takes: none, gives: isMoved },
  stopFront: { takes: none, gives: isStopped },
  resume: { takes: none, gives: isNothing },
  waitUntilIdle: { takes: none, gives: isNothing },
  abort: { takes: none, gives: isNothing },
  runFailure: { takes: none, gives: optional(isRunFailure) },
  markFigures: { takes: none, gives: isNothing },
  figures: { takes: none, gives: isFigures },
  dropCard: { takes: none, gives: isNothing },
  setThinking: { takes: one(isThinkingLevel), gives: isNothing },
  lastExchange: { takes: none, gives: optional(isExchange) },
  status: { takes: statusAfter, gives: isStatus },
  jobOutput: { takes: one(isNumber), gives: isText },
  stopJobs: { takes: stopping, gives: isJobs },
  startSchedules: { takes: none, gives: isNothing },
  pauseSchedules: { takes: none, gives: isNothing },
  removeSchedule: { takes: one(isText), gives: isNothing },
  visitTerminal: { takes: visiting, gives: isVisitFrame },
  questions: { takes: statusAfter, gives: isQuestions },
  answer: { takes: answering, gives: isNothing },
  compact: { takes: one(isCompactionRequest), gives: isCompactionOutcome },
  stopCompaction: { takes: none, gives: isNothing },
  compactionSize: { takes: entries, gives: isCompactionSize },
  idleDue: { takes: none, gives: optional(isNumber) },
} satisfies { [Name in CallName]: Description<Name> };

export function readCall(value: unknown): Call | undefined {
  if (!isRecord(value) || !isText(value.name) || !Array.isArray(value.args)) return undefined;
  if (!Object.hasOwn(CALLS, value.name)) return undefined;
  const name = value.name as CallName;
  return CALLS[name].takes(value.args) ? { name, args: value.args } : undefined;
}

export function performCall(conversation: Conversation, { name, args }: Call) {
  const call = conversation[name] as (...args: unknown[]) => Promise<unknown>;
  return call(...args);
}
