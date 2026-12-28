import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import type { ModelThinkingLevel } from "@earendil-works/pi-ai";
import { InboxDoc, LiveDoc, type SettledSubmissionRecord } from "@earendil-works/pi-durable";
import { tokensOf } from "~/agent/activity-status.ts";
import { startFigures } from "~/agent/conversation-figures.ts";
import type { Conversation, MessageId, RunClock, Settlement, ViewWatch } from "~/agent/conversation.ts";
import { lastExchange } from "~/agent/last-exchange.ts";
import { noteSessionName } from "~/agent/name-note.ts";
import type { Agent } from "~/agent/open-agent.ts";
import { SubagentCard } from "~/agent/subagents/card.ts";
import { createStepReader } from "~/agent/subagents/progress.ts";
import { runningSubagents, stopSubagent, subagentSteps } from "~/agent/subagents/running.ts";
import { noteOpenTodos } from "~/agent/todo-note.ts";
import { userWrite } from "~/agent/user-write.ts";
import { queuedInputs, readDoc } from "~/agent/view-docs.ts";
import { messageOf } from "~/support/message-of.ts";
import { asTyped, type Ran, RAN_ENTRY } from "~/support/user-command.ts";
import { dollars } from "~/console/measurements.ts";
import { COMMAND_NAME } from "~/config/name.ts";

export type LocalOptions = {
  contextWindow: number | undefined;
  think: (level: ModelThinkingLevel) => void;
  warn: (message: string) => void;
};

export function localConversation(agent: Agent, { contextWindow, think, warn }: LocalOptions): Conversation {
  const { harness, root, todos, jobs, schedules, terminals, desk, compactor, undo, sessionName } = agent;
  let clock: RunClock | undefined;
  const readSteps = createStepReader();
  let figuresSinceMark: Awaited<ReturnType<typeof startFigures>> | undefined;
  let reported = 0;
  let told = 0;
  let reportedNotRun = 0;
  let toldNotRun = 0;

  async function costStopOf(reason: string) {
    const stopped = reason === "aborted" ? await desk.stopped(context) : undefined;
    return stopped && { reason: "cost limit", detail: costStop(stopped) };
  }

  function viewOf(watch: Awaited<ReturnType<typeof root.watch>>, shown: Pick<ViewWatch, "contextWindow" | "clock">) {
    return {
      ...shown,
      value: watch.value,
      start: (onChange: Parameters<ViewWatch["start"]>[0]) =>
        watch.start(async (call) => {
          if (call.kind === "value") await onChange(call.ops);
        }),
      stop: async () => void (await watch.stop()),
    };
  }

  async function subagentWatch(of: number) {
    const id = of as typeof root.id;
    const card = await harness.snapshot(SubagentCard, id, context);
    const conversation = card && (await harness.conversation(id, context));
    if (!conversation) throw new Error("No such subagent");
    const watch = await conversation.watch(context);
    return viewOf(watch, { clock: { startedAt: card.startedAt, tokensBefore: { input: 0, output: 0 } } });
  }

  return {
    session: agent.session,
    hasUnfinishedRun: agent.hasUnfinishedRun,
    async submit(sent) {
      if (sent.delivery === "record") {
        return (await root.submit(userWrite(ranEntry(sent.ran), sent.text), context)).id;
      }
      const { text, delivery, ran } = sent;
      const entry = ran && ranEntry(ran);
      if (delivery === "prompt") {
        await agent.readCompactAt();
        await desk.newAnswer(context);
        await jobs.tellInterrupted(context);
        await jobs.tellDropped(context);
        await schedules.tellDropped(context);
        await terminals.tellGone(context);
        await noteOpenTodos(root, todos, context).catch((error: unknown) => warn(messageOf(error)));
        if (sessionName) {
          await noteSessionName(root, sessionName, context).catch((error: unknown) => warn(messageOf(error)));
        }
        await undo.beforePrompt(ran ? asTyped(ran.command) : text);
      }
      const whenBusy = delivery === "prompt" ? (ran ? ("steer" as const) : undefined) : delivery;
      const input = { type: "input" as const, content: text, ...(whenBusy && { whenBusy }), ...(entry && { entry }) };
      const { id } = await root.submit(input, context);
      if (delivery === "prompt") undo.afterPrompt();
      return id;
    },
    async settled(id: MessageId) {
      const submission = await harness.submission(id, context);
      if (!submission) throw new Error(`Unknown message: ${id}`);
      const settlement = settlementOf(await submission.wait(context));
      if (settlement.kind === "answered") return settlement;
      return { ...settlement, ...(await costStopOf(settlement.reason)) };
    },
    async queued() {
      const inputs = queuedInputs(await harness.snapshot(InboxDoc, root.id, context));
      const found = await Promise.all(inputs.map(({ id }) => harness.submission(id, context)));
      return inputs.filter((_, index) => found[index]);
    },
    async watch(of) {
      if (of !== undefined) return subagentWatch(of);
      const watch = await root.watch(context);
      if (!clock || !readDoc(watch.value, LiveDoc)?.run) {
        clock = { startedAt: Date.now(), tokensBefore: tokensOf(watch.value) };
      }
      return viewOf(watch, { contextWindow, clock });
    },
    subagents: () => runningSubagents(harness, root.id, context),
    subagentSteps: () => subagentSteps(harness, root.id, readSteps, context),
    stopSubagent: (id) =>
      stopSubagent(
        { harness, root: root.id },
        id,
        { job: (job) => jobs.stop("user", (one) => one.id === job, context), front: jobs.frontAgents.stop },
        context,
      ),
    async resume() {
      undo.resumed();
      await terminals.tellGone(context);
      harness.resume();
    },
    waitUntilIdle: () => root.waitForIdle(context),
    abort: async () => void (await root.abort(context)),
    async runFailure() {
      const failure = (await harness.snapshot(LiveDoc, root.id, context))?.runFailure;
      if (!failure) return undefined;
      const detail = typeof failure.detail === "string" ? { detail: failure.detail } : {};
      return (await costStopOf(failure.reason)) ?? { reason: failure.reason, ...detail };
    },
    async markFigures() {
      told = reported;
      toldNotRun = reportedNotRun;
      undo.forget();
      figuresSinceMark = await startFigures(agent, contextWindow, context);
    },
    dropCard: async () => undo.forget(),
    async figures(wanted) {
      if (!figuresSinceMark) throw new Error("No figures were marked");
      const changed =
        wanted?.card === false
          ? undefined
          : await undo.changes().catch((error: unknown) => void warn(messageOf(error)));
      const figures = { ...(await figuresSinceMark()), ...(changed && { changed }) };
      const notRunInAll = agent.unrunCount();
      const blockedInAll = agent.blockedCount() + notRunInAll;
      if (blockedInAll === 0) return figures;
      reported = blockedInAll;
      reportedNotRun = notRunInAll;
      const since = blockedInAll > told && { blocked: blockedInAll - told, notRun: notRunInAll - toldNotRun };
      return { ...figures, blockedInAll, notRunInAll, ...since };
    },
    async setThinking(level) {
      think(level);
      await root.configure({ thinkingLevel: level }, context);
    },
    lastExchange: () => lastExchange(agent, context),
    status: (after) => jobs.status(after, context),
    async moveCommands() {
      const inbox = await harness.snapshot(InboxDoc, root.id, context);
      const isSteered = queuedInputs(inbox).some(({ mode }) => mode === "steer");
      if (!isSteered) return "nothingQueued";
      const calls = (await harness.snapshot(LiveDoc, root.id, context))?.tools ?? [];
      return jobs.moveForeground(calls.filter((call) => call.status !== "done").length);
    },
    stopFront: () => jobs.stopForeground(context),
    jobOutput: async (job) => terminals.screenOf(job) ?? jobs.output(job, context),
    async stopJobs(by, job) {
      const stopped = await jobs.stop(by, (one) => job === undefined || one.id === job, context);
      return [...stopped, ...(await terminals.stop(by, job, context))];
    },
    visitTerminal: async (job, step) => terminals.visit(job, step),
    startSchedules: () => schedules.start(context),
    pauseSchedules: () => schedules.pause(context),
    removeSchedule: (id) => schedules.remove(id, context),
    questions: (after) => desk.pending(after, context),
    answer: (question, reply) => desk.answer(question, reply, context),
    compact: (request) => compactor.compact(request, context),
    stopCompaction: () => compactor.stopAll(context),
    compactionSize: (from, to) => compactor.measured(from, to, context),
    idleDue: () => compactor.idleDue(context),
    [Symbol.asyncDispose]: () => agent[Symbol.asyncDispose](),
  };
}

const ranEntry = (ran: Ran) => ({ kind: RAN_ENTRY, data: { ran } });

const costStop = ({ spent, limit }: { spent: number; limit: number }) =>
  `this answer has cost ${dollars(spent)}, over the limit of ${dollars(limit)}. Change it with ${COMMAND_NAME} settings cost-limit`;

function settlementOf(record: SettledSubmissionRecord): Settlement {
  if (record.status !== "unanswered") return { kind: "answered" };
  const detail = typeof record.detail === "string" ? { detail: record.detail } : {};
  const kind = record.entry === undefined ? "dropped" : "unanswered";
  return { kind, reason: record.reason, ...detail };
}
