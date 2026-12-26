import type { QuestionDesk } from "~/agent/questions/desk.ts";
import type { Context } from "@earendil-works/chord/context";
import {
  type Conversation,
  type ConversationId,
  defineExtension,
  type Harness,
  type SubmissionId,
  type ToolExecutionApi,
  type Tx,
} from "@earendil-works/pi-durable";
import { CurrentMachineDoc } from "~/agent/machines/current.ts";
import { quietNotice, SCHEDULE_NOTE, wakingNotice } from "~/agent/jobs/notices.ts";
import {
  delayToNext,
  dropRun,
  dueAt,
  fire,
  recallDropped,
  RECHECK_MS,
  type RunOutcome,
  settleRun,
  takeDue,
} from "~/agent/schedules/due.ts";
import { isSessionFailure } from "~/agent/session-failure.ts";
import { hasSchedules, markScheduled, unmarkScheduled } from "~/agent/schedules/mark.ts";
import { dueNotice, failureNotice } from "~/agent/schedules/notices.ts";
import { removeFrom } from "~/agent/schedules/removal.ts";
import type { ScheduleStatus } from "~/agent/schedules/status.ts";
import { type Schedule, SchedulesDoc, schedulesOf } from "~/agent/schedules/store.ts";
import { scheduleTool } from "~/agent/schedules/tool.ts";
import { describeWhen, nextAfter, readWhen, timeInWords } from "~/agent/schedules/when.ts";
import { clean } from "~/console/rendering/clean.ts";
import { cut } from "~/console/rendering/cut.ts";
import { flatten } from "~/console/rendering/one-line.ts";
import type { Clock } from "~/support/clock.ts";
import { messageOf } from "~/support/message-of.ts";

const MOST_SCHEDULES = 20;
const LONGEST_TITLE = 60;
const AFTER_A_FAULT_MS = 60_000;

const COSTS = "Each scheduled run costs money.";
const LIVES =
  "Schedules run only while this chat is open or in the background. " +
  "A time that passes while it is closed runs once when it opens again.";
const NOT_STARTED =
  "This is a single run, so the schedule has not started. It starts when this session is open in a chat " +
  "(/ -i) or sent to the background with Ctrl+B. Tell the user.";

export type ScheduleRun = { title: string; failed: boolean; isLast: boolean };

export type SchedulesOptions = {
  session: string;
  clock: Clock;
  harness: () => Harness;
  root: () => Conversation;
  warn: (message: string) => void;
  ran?: (run: ScheduleRun) => void;
  desk: Pick<QuestionDesk, "spent" | "answerStarts">;
};

export function createSchedules({ session, clock, harness, root, warn, ran, desk }: SchedulesOptions) {
  let isTicking = false;
  let isClosed = false;
  let timer: Disposable | undefined;
  let changed = () => {};
  const followed = new Set<SubmissionId>();

  const read = (context: Context) => harness().snapshot(SchedulesDoc, root().id, context);

  function report(error: unknown) {
    if (!isClosed) warn(messageOf(error));
  }

  function stopTimer() {
    timer?.[Symbol.dispose]();
    timer = undefined;
  }

  async function arm(context: Context) {
    const doc = await read(context);
    stopTimer();
    if (!isTicking || !doc) return;
    const delay = delayToNext(doc, clock.now());
    if (delay !== undefined) timer = clock.after(delay, () => void check(context));
  }

  function followZone() {
    const found = clock.zone();
    if (found !== undefined && found !== process.env.TZ) process.env.TZ = found;
  }

  const currentIn = async (tx: Tx, conversation: ConversationId) =>
    (await tx.doc(CurrentMachineDoc, conversation)).machine ?? undefined;

  async function check(context: Context) {
    if (!isTicking) return;
    followZone();
    try {
      const spent = await desk.spent(context);
      const sent = await harness().commit(async (tx) => {
        if (!isTicking) return undefined;
        const doc = await schedulesOf(tx, root().id);
        const now = clock.now();
        await recallDropped(tx, doc, now);
        const fired = takeDue(doc, now);
        if (fired.length === 0) return undefined;
        await desk.answerStarts(tx, spent);
        const current = await currentIn(tx, root().id);
        const submission = await root().admit(tx, wakingNotice(dueNotice(fired, now, current)));
        for (const { schedule, due } of fired) {
          doc.runs.push({ schedule: schedule.id, title: schedule.title, due, submission });
        }
        return submission;
      }, context);
      if (sent !== undefined) follow(sent, context);
      await arm(context);
    } catch (error) {
      report(error);
      stopTimer();
      if (isSessionFailure(error)) return;
      if (isTicking) timer = clock.after(AFTER_A_FAULT_MS, () => void check(context));
    }
  }

  async function outcomeOf(id: SubmissionId, context: Context): Promise<RunOutcome | "dropped"> {
    const record = await (await harness().submission(id, context))?.wait(context);
    if (!record) return "aborted";
    if (record.status !== "unanswered") return "answered";
    if (record.entry === undefined) return "dropped";
    return record.reason === "aborted" ? "aborted" : "failed";
  }

  async function settle(id: SubmissionId, context: Context) {
    const outcome = await outcomeOf(id, context);
    const ended = await harness().commit(async (tx) => {
      const doc = await schedulesOf(tx, root().id);
      if (outcome === "dropped") {
        dropRun(doc, id, clock.now() + RECHECK_MS);
        return undefined;
      }
      const titles = doc.runs.filter((run) => run.submission === id).map((run) => run.title);
      const lines = settleRun(doc, id, outcome);
      if (lines.length > 0) await root().admit(tx, quietNotice(failureNotice(lines), SCHEDULE_NOTE));
      if (outcome === "aborted" || titles.length === 0) return undefined;
      const isLast = doc.schedules.every((schedule) => dueAt(schedule) === undefined);
      return { title: titles.join(", "), failed: outcome === "failed", isLast };
    }, context);
    if (ended) ran?.(ended);
    await unmarkIfNone(context);
  }

  async function unmarkIfNone(context: Context) {
    if (!hasSchedules(session)) return;
    await harness().commit(async (tx) => {
      if ((await schedulesOf(tx, root().id)).schedules.length === 0) unmarkScheduled(session);
    }, context);
  }

  async function tellDropped(context: Context) {
    await harness().commit(async (tx) => {
      if (!isTicking) return;
      const doc = await schedulesOf(tx, root().id);
      const now = clock.now();
      await recallDropped(tx, doc, now);
      const undelivered = doc.schedules.filter((schedule) => schedule.state.kind === "undelivered");
      if (undelivered.length === 0) return;
      await root().admit(
        tx,
        quietNotice(
          dueNotice(
            undelivered.map((one) => fire(one, now)),
            now,
            await currentIn(tx, root().id),
          ),
        ),
      );
      const told = new Set(undelivered.map((one) => one.id));
      doc.schedules = doc.schedules.filter((schedule) => schedule.state.kind !== "sent" || !told.has(schedule.id));
    }, context);
    await unmarkIfNone(context);
  }

  function follow(id: SubmissionId, context: Context) {
    if (followed.has(id)) return;
    followed.add(id);
    void settle(id, context).catch(report);
  }

  function said(schedule: Schedule, now: number) {
    const due = dueAt(schedule);
    const next = due === undefined ? "paused after repeated failures" : timeInWords(due, now);
    return `${schedule.id} · ${schedule.title} · ${describeWhen(schedule.when, now)} · next: ${next}`;
  }

  async function create(
    { when: text, prompt, title }: { when: string; prompt: string; title: string },
    api: ToolExecutionApi,
    context: Context,
  ) {
    const now = clock.now();
    const shown = cut(flatten(clean(title)), LONGEST_TITLE);
    if (!shown.trim() || !prompt.trim()) throw new Error("create needs a title and a prompt");
    const { id, when, next } = await api.commit(async (tx) => {
      const doc = await schedulesOf(tx, api.conversationId);
      const known = doc.schedules.find((schedule) => schedule.call === api.taskId);
      if (known) return { id: known.id, when: { ...known.when }, next: dueAt(known) ?? now };
      const read = readWhen(text, now);
      if (doc.schedules.length >= MOST_SCHEDULES) {
        throw new Error(`This conversation has ${MOST_SCHEDULES} schedules already. Remove one first.`);
      }
      const current = await currentIn(tx, api.conversationId);
      const machine = current && { machine: { ...current } };
      const id = crypto.randomUUID().slice(0, 6);
      const state = { kind: "active", next: read.next } as const;
      markScheduled(session);
      doc.schedules.push({
        id,
        call: api.taskId,
        title: shown,
        prompt,
        when: read.when,
        state,
        failures: 0,
        ...machine,
      });
      return { id, ...read };
    }, context);
    const started = isTicking ? [] : [NOT_STARTED];
    const head = `Scheduled "${shown}" (id ${id}): ${describeWhen(when, now)}. Next: ${timeInWords(next, now)}.`;
    return { title: shown, text: [head, COSTS, LIVES, ...started].join(" ") };
  }

  async function remove(id: string, context: Context) {
    const title = await harness().commit((tx) => removeFrom(tx, root().id, id, clock.now()), context);
    await unmarkIfNone(context);
    return title;
  }

  function onlyHere(api: ToolExecutionApi) {
    if (api.conversationId !== root().id) throw new Error("Only the main conversation can use schedules");
  }

  const tool = scheduleTool({
    create(request, api, context) {
      onlyHere(api);
      return create(request, api, context);
    },
    async list(api, context) {
      onlyHere(api);
      const now = clock.now();
      const schedules = (await read(context))?.schedules ?? [];
      return schedules.length === 0 ? "No schedules" : schedules.map((one) => said(one, now)).join("\n");
    },
    async remove(id, api, context) {
      onlyHere(api);
      const title = await remove(id, context);
      if (title === undefined) throw new Error(`No schedule ${id}`);
      return { title, text: `Removed ${title}` };
    },
  });

  return {
    extension: defineExtension({ name: "schedules", tools: [tool] }),
    async observe(onChange: () => void, context: Context) {
      changed = onChange;
      await harness().commit(async (tx) => void ((await schedulesOf(tx, root().id)).isTicking = false), context);
      const advance = () => {
        changed();
        void arm(context).catch(report);
      };
      await harness().observeDoc(SchedulesDoc, root().id, { advance, end: () => changed() }, context);
    },
    async status(context: Context): Promise<ScheduleStatus> {
      const now = clock.now();
      const active = ((await read(context))?.schedules ?? []).flatMap((schedule) => {
        const { id, title, prompt, when } = schedule;
        const next = dueAt(schedule);
        return next === undefined ? [] : [{ id, title, prompt, when: describeWhen(when, now), next }];
      });
      return { isTicking, active };
    },
    async start(context: Context) {
      isTicking = true;
      followZone();
      const runs = await harness().commit(async (tx) => {
        const doc = await schedulesOf(tx, root().id);
        doc.isTicking = true;
        await recallDropped(tx, doc, clock.now());
        for (const schedule of doc.schedules) {
          if (schedule.state.kind === "undelivered") schedule.state.retry = clock.now();
          if (schedule.state.kind !== "failedOut") continue;
          const next = nextAfter(schedule.when, clock.now());
          if (next === undefined) continue;
          schedule.state = { kind: "active", next };
          schedule.failures = 0;
        }
        return doc.runs.map((run) => run.submission);
      }, context);
      for (const run of runs) follow(run, context);
      await check(context);
      changed();
    },
    async pause(context: Context) {
      isTicking = false;
      stopTimer();
      await harness().commit(async (tx) => void ((await schedulesOf(tx, root().id)).isTicking = false), context);
      changed();
    },
    tellDropped,
    isAnswering: (context: Context) =>
      harness().commit(async (tx) => {
        const { runs } = await schedulesOf(tx, root().id);
        const sent = await Promise.all(runs.map((run) => tx.submission(run.submission)));
        return sent.some((one) => one?.status === "placed");
      }, context),
    remove: async (id: string, context: Context) => void (await remove(id, context)),
    close() {
      isClosed = true;
      isTicking = false;
      stopTimer();
    },
  };
}

export type Schedules = ReturnType<typeof createSchedules>;
