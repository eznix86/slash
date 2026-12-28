import { type CompactionOutcome, isCompactionOutcome } from "~/agent/compaction-outcome.ts";
import type { ModelThinkingLevel } from "@earendil-works/pi-ai";
import type { EntryId } from "~/agent/conversation.ts";
import type { JobInfo } from "~/agent/jobs/status.ts";
import type { ScheduleInfo } from "~/agent/schedules/status.ts";
import { type Call, isJobs, isSchedules, readCall } from "~/agent/conversation-calls.ts";
import type { ModelChoice } from "~/config/settings.ts";
import type { SessionPick } from "~/sessions/choose-session.ts";
import type { PlaceKind } from "~/sessions/place.ts";
import { isSessionId } from "~/sessions/session-ids.ts";
import { isRecord, isOptionalText, isText } from "~/support/guards.ts";
import { isStarter, type Starter } from "~/tasks/record.ts";
import { connectMessages, type Connection, Refused, within } from "~/support/socket-messages.ts";

export const PROTOCOL_VERSION = 15;

const STILL_UNDERSTOOD_VERSIONS = [14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1];

export const SERVED_TO_OLDER = {
  versions: [14, 13, 12],
  serves: ({ kind }: Request) => ["ping", "partial", "stop", "output", "stopJob"].includes(kind),
};

export type Measures = "process" | "turns";

export type Start = {
  kind: "start";
  place: PlaceKind;
  session: SessionPick;
  offersWaysOut: boolean;
  measures: Measures;
  person: boolean;
};

export type Open = { kind: "open"; model: ModelChoice; announce: boolean; asJob?: boolean };

export type WorksIn = "copy" | "folder";

export type BecomeTask = {
  kind: "background";
  draft: string;
  pending?: string;
  title?: string;
  startedBy?: Starter;
};

export type Request =
  | Start
  | Open
  | BecomeTask
  | { kind: "close" }
  | { kind: "ping" }
  | { kind: "partial" }
  | { kind: "stop" }
  | { kind: "move"; takesDraft: boolean }
  | { kind: "yield"; draft: string }
  | { kind: "output"; job: number }
  | { kind: "stopJob"; job: number }
  | { kind: "removeSchedule"; id: string }
  | { kind: "attach" }
  | { kind: "seen"; through: EntryId }
  | { kind: "detach" }
  | { kind: "abandon" }
  | { kind: "call"; call: Call }
  | { kind: "watch"; watch: number; of?: number }
  | { kind: "unwatch"; watch: number };

type Nothing = Record<string, unknown>;

export type Thinking = {
  levels: readonly ModelThinkingLevel[];
  chosen?: ModelThinkingLevel;
  inEffect?: ModelThinkingLevel;
};

export type Answers = {
  open: { hasUnfinishedRun: boolean; thinking: Thinking };
  background: { task: number; title?: string; notifies?: boolean; worksIn?: WorksIn };
  close: Nothing;
  ping: { state?: "running" | "waiting"; asking?: boolean; jobs?: JobInfo[]; schedules?: ScheduleInfo[] };
  partial: { answer?: string };
  stop: Nothing;
  move: { task?: number; draft?: string };
  yield: { isKept: boolean };
  output: { text: string };
  stopJob: Nothing;
  removeSchedule: Nothing;
  detach: Nothing;
  abandon: Nothing;
};

export type Draft = { text: string; isRunning: boolean };

export type ScreenUpdate =
  | { kind: "claimed"; session: string; becomesCurrent: boolean }
  | {
      kind: "opened";
      model: ModelChoice;
      thinking: Thinking;
      firstLine: string;
      warnings: string[];
      draft?: Draft;
      compacted?: CompactionOutcome;
    }
  | { kind: "intro"; text: string }
  | { kind: "delivered"; text: string }
  | { kind: "preparing"; text: string }
  | { kind: "warning"; text: string }
  | { kind: "moved" };

const isThinking = (value: unknown): value is Thinking =>
  isRecord(value) &&
  Array.isArray(value.levels) &&
  value.levels.every(isText) &&
  isOptionalText(value.chosen) &&
  isOptionalText(value.inEffect);

const ANSWERS = {
  open: (value: unknown): value is Answers["open"] =>
    isRecord(value) && typeof value.hasUnfinishedRun === "boolean" && isThinking(value.thinking),
  background: (value: unknown): value is Answers["background"] =>
    isRecord(value) &&
    typeof value.task === "number" &&
    isOptionalText(value.title) &&
    (value.notifies === undefined || typeof value.notifies === "boolean") &&
    (value.worksIn === undefined || value.worksIn === "copy" || value.worksIn === "folder"),
  close: isRecord,
  ping: (value: unknown): value is Answers["ping"] =>
    isRecord(value) &&
    (value.state === undefined || value.state === "running" || value.state === "waiting") &&
    (value.jobs === undefined || isJobs(value.jobs)) &&
    (value.schedules === undefined || isSchedules(value.schedules)) &&
    (value.asking === undefined || typeof value.asking === "boolean"),
  partial: (value: unknown): value is Answers["partial"] =>
    isRecord(value) && (value.answer === undefined || isText(value.answer)),
  stop: isRecord,
  move: (value: unknown): value is Answers["move"] =>
    isRecord(value) && (value.task === undefined || typeof value.task === "number") && isOptionalText(value.draft),
  yield: (value: unknown): value is Answers["yield"] => isRecord(value) && typeof value.isKept === "boolean",
  output: (value: unknown): value is Answers["output"] => isRecord(value) && isText(value.text),
  stopJob: isRecord,
  removeSchedule: isRecord,
  detach: isRecord,
  abandon: isRecord,
} satisfies { [Kind in keyof Answers]: (value: unknown) => value is Answers[Kind] };

type Read<Kind extends Request["kind"]> = (
  body: Record<string, unknown>,
) => Extract<Request, { kind: Kind }> | undefined;

type Bare = "close" | "ping" | "partial" | "stop" | "attach" | "detach" | "abandon";

const bare =
  <Kind extends Bare>(kind: Kind) =>
  () => ({ kind });

const aboutJob =
  <Kind extends "output" | "stopJob">(kind: Kind) =>
  ({ job }: Record<string, unknown>) =>
    typeof job === "number" ? { kind, job } : undefined;

function readWatch({ watch, of }: Record<string, unknown>) {
  if (typeof watch !== "number" || (of !== undefined && typeof of !== "number")) return undefined;
  return { kind: "watch" as const, watch, of };
}

const isPlace = (value: unknown): value is PlaceKind => value === "folder" || value === "global";

function readPick(value: unknown): SessionPick | undefined {
  if (!isRecord(value)) return undefined;
  if (value.kind === "named") return isText(value.id) ? { kind: "named", id: value.id } : undefined;
  if (value.kind === "tab") {
    if (!isText(value.id) || !isSessionId(value.id) || typeof value.isNew !== "boolean") return undefined;
    return { kind: "tab", id: value.id, isNew: value.isNew };
  }
  if (value.kind !== "current" && value.kind !== "new" && value.kind !== "aside") return undefined;
  return { kind: value.kind };
}

function readModel(value: unknown): ModelChoice | undefined {
  if (!isRecord(value) || !isText(value.provider) || !isText(value.modelId)) return undefined;
  return { provider: value.provider, modelId: value.modelId };
}

const REQUESTS = {
  start({ place, session, offersWaysOut, measures, person }) {
    const pick = readPick(session);
    if (!pick || !isPlace(place) || typeof offersWaysOut !== "boolean" || typeof person !== "boolean") return undefined;
    if (measures !== "process" && measures !== "turns") return undefined;
    return { kind: "start", place, session: pick, offersWaysOut, measures, person };
  },
  open({ model, announce, asJob }) {
    const chosen = readModel(model);
    if (!chosen || typeof announce !== "boolean") return undefined;
    if (asJob !== undefined && typeof asJob !== "boolean") return undefined;
    return { kind: "open", model: chosen, announce, asJob };
  },
  background({ draft, pending, title, startedBy }) {
    if (!isText(draft) || !isOptionalText(pending) || !isOptionalText(title)) return undefined;
    if (startedBy !== undefined && !isStarter(startedBy)) return undefined;
    return { kind: "background", draft, pending, title, startedBy };
  },
  close: bare("close"),
  ping: bare("ping"),
  partial: bare("partial"),
  stop: bare("stop"),
  move: ({ takesDraft }) => (typeof takesDraft === "boolean" ? { kind: "move", takesDraft } : undefined),
  yield: ({ draft }) => (isText(draft) ? { kind: "yield", draft } : undefined),
  output: aboutJob("output"),
  stopJob: aboutJob("stopJob"),
  attach: bare("attach"),
  seen: ({ through }) => (typeof through === "number" ? { kind: "seen", through: through as EntryId } : undefined),
  removeSchedule: ({ id }) => (isText(id) ? { kind: "removeSchedule", id } : undefined),
  detach: bare("detach"),
  abandon: bare("abandon"),
  call(body) {
    const call = readCall(body.call);
    return call && { kind: "call", call };
  },
  watch: readWatch,
  unwatch: ({ watch }) => (typeof watch === "number" ? { kind: "unwatch", watch } : undefined),
} satisfies { [Kind in Request["kind"]]: Read<Kind> };

export function readRequest(body: unknown): Request | undefined {
  if (!isRecord(body) || typeof body.kind !== "string" || !Object.hasOwn(REQUESTS, body.kind)) return undefined;
  return REQUESTS[body.kind as Request["kind"]](body);
}

function readDraft(value: unknown): Draft | undefined {
  if (!isRecord(value) || !isText(value.text) || typeof value.isRunning !== "boolean") return undefined;
  return { text: value.text, isRunning: value.isRunning };
}

export function readScreenUpdate(body: unknown): ScreenUpdate | undefined {
  if (!isRecord(body)) return undefined;
  const { kind, text, firstLine, warnings } = body;
  switch (kind) {
    case "moved":
      return { kind };
    case "warning":
    case "intro":
    case "delivered":
    case "preparing":
      return isText(text) ? { kind, text } : undefined;
    case "claimed": {
      const { session, becomesCurrent } = body;
      if (!isText(session) || typeof becomesCurrent !== "boolean") return undefined;
      return { kind, session, becomesCurrent };
    }
    case "opened": {
      const model = readModel(body.model);
      const { thinking } = body;
      if (!model || !isThinking(thinking) || !isText(firstLine)) return undefined;
      if (!Array.isArray(warnings) || !warnings.every(isText)) return undefined;
      const compacted = isCompactionOutcome(body.compacted) ? body.compacted : undefined;
      return { kind, model, thinking, firstLine, warnings, draft: readDraft(body.draft), compacted };
    }
    default:
      return undefined;
  }
}

export async function askOver<Kind extends keyof Answers>(connection: Connection, request: Request & { kind: Kind }) {
  const answer = await connection.ask(request);
  const isExpected = ANSWERS[request.kind as Kind] as (value: unknown) => value is Answers[Kind];
  if (!isExpected(answer)) throw new Error("The answer could not be read");
  return answer;
}

export async function isOfThisVersion(socket: string) {
  const connection = await connectMessages(socket, PROTOCOL_VERSION);
  try {
    await within(1000, askOver<"ping">(connection, { kind: "ping" }));
    return true;
  } catch (error) {
    return !(error instanceof Refused);
  } finally {
    connection.close();
  }
}

export async function askHost<
  Kind extends "ping" | "partial" | "stop" | "move" | "output" | "stopJob" | "removeSchedule",
>(socket: string, request: Request & { kind: Kind }, milliseconds = 1000) {
  async function askIn(version: number) {
    const connecting = connectMessages(socket, version);
    try {
      return await within(
        milliseconds,
        connecting.then((connection) => askOver<Kind>(connection, request)),
      );
    } finally {
      void connecting.then(
        (connection) => connection.close(),
        () => {},
      );
    }
  }
  let refused: unknown;
  for (const version of [PROTOCOL_VERSION, ...STILL_UNDERSTOOD_VERSIONS]) {
    try {
      return await askIn(version);
    } catch (error) {
      if (!(error instanceof Refused)) throw error;
      refused = error;
    }
  }
  throw refused;
}
