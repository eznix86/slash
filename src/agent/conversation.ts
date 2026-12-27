import type { Op } from "@earendil-works/chord/delta";
import type { ModelThinkingLevel } from "@earendil-works/pi-ai";
import type { ConversationView, EntryId, SubmissionId } from "@earendil-works/pi-durable";
import type { CompactionOutcome, CompactionRequest } from "~/agent/compaction-outcome.ts";
import type { CompactionSize } from "~/agent/context-size.ts";
import type { ConversationStatus, JobInfo } from "~/agent/jobs/status.ts";
import type { Moved } from "~/agent/jobs/front-commands.ts";
import type { Stopper } from "~/agent/jobs/jobs.ts";
import type { SubagentInfo, SubagentSteps } from "~/agent/subagents/running.ts";
import type { VisitFrame, VisitStep } from "~/agent/terminals/visit.ts";
import type { ActivityStatus } from "~/console/components/activity.ts";
import type { ConversationFigures } from "~/console/measurements.ts";
import type { SendMode } from "~/console/steering.ts";
import type { Question, Reply } from "~/support/question.ts";
import type { Ran } from "~/support/user-command.ts";

export type MessageId = SubmissionId;

export type { EntryId };

export type Message =
  { text: string; delivery: "prompt" | SendMode; ran?: Ran } | { text: string; delivery: "record"; ran: Ran };

export type Settlement =
  | { kind: "answered" }
  | { kind: "unanswered"; reason: string; detail?: string }
  | { kind: "dropped"; reason: string; detail?: string };

export type QueuedMessage = { id: MessageId; text: string };

export type RunFailure = { reason: string; detail?: string };

export type Exchange = { sent: string; answer?: string };

export type Stopped = { commands: number; subagents: number; settling: number };

export type Tokens = NonNullable<ActivityStatus["tokens"]>;

export type RunClock = { startedAt: number; tokensBefore: Tokens };

export type ViewWatch = {
  readonly value: ConversationView;
  readonly contextWindow?: number;
  readonly clock: RunClock;
  start(onChange: (ops: readonly Op[]) => Promise<void>): void;
  stop(): Promise<void>;
};

export type Conversation = AsyncDisposable & {
  readonly session: string;
  readonly hasUnfinishedRun: boolean;
  submit(message: Message): Promise<MessageId>;
  settled(id: MessageId): Promise<Settlement>;
  queued(): Promise<QueuedMessage[]>;
  moveCommands(): Promise<Moved>;
  stopFront(): Promise<Stopped>;
  watch(of?: number): Promise<ViewWatch>;
  subagents(): Promise<SubagentInfo[]>;
  subagentSteps(): Promise<SubagentSteps[]>;
  stopSubagent(id: number): Promise<void>;
  resume(): Promise<void>;
  waitUntilIdle(): Promise<void>;
  abort(): Promise<void>;
  runFailure(): Promise<RunFailure | undefined>;
  markFigures(): Promise<void>;
  figures(wanted?: { card: boolean }): Promise<ConversationFigures>;
  dropCard(): Promise<void>;
  setThinking(level: ModelThinkingLevel): Promise<void>;
  lastExchange(): Promise<Exchange | undefined>;
  status(after?: string): Promise<ConversationStatus>;
  jobOutput(job: number): Promise<string>;
  stopJobs(by: Stopper, job?: number): Promise<JobInfo[]>;
  startSchedules(): Promise<void>;
  pauseSchedules(): Promise<void>;
  removeSchedule(id: string): Promise<void>;
  visitTerminal(job: number, step: VisitStep): Promise<VisitFrame>;
  questions(after?: string): Promise<Question[]>;
  answer(question: number, reply: Reply): Promise<void>;
  compact(request: CompactionRequest): Promise<CompactionOutcome>;
  stopCompaction(): Promise<void>;
  compactionSize(from: EntryId, to: EntryId): Promise<CompactionSize>;
  idleDue(): Promise<number | undefined>;
};
