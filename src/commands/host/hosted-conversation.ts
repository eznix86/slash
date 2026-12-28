import type { EntryId } from "~/agent/conversation.ts";
import { eachChange } from "~/agent/changes.ts";
import { type Endless, isQuiet } from "~/agent/jobs/status.ts";
import { ticking } from "~/agent/schedules/status.ts";
import type { Conversation, RunFailure } from "~/agent/conversation.ts";
import { failureLine } from "~/agent/run.ts";
import { newestEntry } from "~/agent/transcript/follow.ts";
import { isSessionFailure } from "~/agent/session-failure.ts";
import { type Measurements, measureProcess } from "~/console/measurements.ts";
import { describeFailure } from "~/support/interrupt.ts";
import { asTyped } from "~/support/user-command.ts";
import type { Measures, Thinking } from "~/tasks/protocol.ts";
import type { Outcome } from "~/tasks/record.ts";

export type HostedOptions = { measures: Measures; thinking: Thinking; onIdle: () => void };

export function hostedConversation(agent: Conversation, { measures, thinking, onIdle }: HostedOptions) {
  const endless: Endless = measures === "process" ? "leftOut" : "waitedFor";
  let level = thinking;
  let latest = 0;
  let isRunning = false;
  let isBusy = false;
  let isScheduled = false;
  let isHeeding = false;
  let hasMarked = false;
  let endedAt: EntryId | undefined;
  let seenThrough: EntryId | undefined;
  let isTold = false;
  let since: Measurements | undefined;
  let measured: Measurements | undefined;
  let outcome: Outcome = { kind: "finished" };
  let prompt: string | undefined;
  let startedAt = Date.now();

  const lastOutcome = () =>
    agent
      .runFailure()
      .then(outcomeOf)
      .catch((error: unknown): Outcome => ({ kind: "failed", reason: describeFailure(error) }));

  const quiet = () =>
    eachChange(
      (...after) => agent.status(...after),
      (status) => (isQuiet(status, endless) ? "stop" : undefined),
    );

  async function settle(run: number) {
    const ended = await lastOutcome();
    if (run !== latest) return false;
    outcome = ended;
    measured = measureProcess(since);
    return true;
  }

  async function follow(run: number) {
    await agent.waitUntilIdle().catch(() => {});
    const end = await newestEntry(agent).catch(() => undefined);
    if (!(await settle(run))) return;
    endedAt = end;
    isRunning = false;
    onIdle();
    await quiet().catch(() => {});
    if (!(await settle(run))) return;
    isBusy = false;
    onIdle();
  }

  async function mark() {
    since = measures === "process" && !hasMarked ? undefined : measureProcess();
    measured = undefined;
    await agent.markFigures();
    hasMarked = true;
  }

  async function startClock() {
    const watch = await agent.watch();
    await watch.stop();
  }

  async function running<T>(start: () => Promise<T>) {
    const run = ++latest;
    const isStarting = !isRunning;
    isRunning = true;
    isBusy = true;
    isTold = false;
    try {
      if (isStarting) {
        measured = undefined;
        startedAt = Date.now();
        await startClock();
        if (!hasMarked) await mark();
        else await agent.dropCard();
      }
      return await start();
    } finally {
      void follow(run);
    }
  }

  function noteSchedules(scheduled: boolean) {
    const hasEnded = isScheduled && !scheduled;
    isScheduled = scheduled;
    if (hasEnded) onIdle();
  }

  function fail(error: Error) {
    latest++;
    endedAt = undefined;
    isTold = false;
    outcome = { kind: "failed", reason: describeFailure(error.cause ?? error) };
    isRunning = false;
    isBusy = false;
    isScheduled = false;
    onIdle();
  }

  const heed = () =>
    eachChange(
      (...after) => agent.status(...after),
      async (status) => {
        if (status.isRunning && !isRunning) await running(async () => {});
        noteSchedules(ticking(status.schedules).length > 0);
      },
    );

  const conversation: Conversation = {
    ...agent,
    submit(message) {
      if (message.delivery === "record") return agent.submit(message);
      if (!isRunning) prompt = message.ran ? asTyped(message.ran.command) : message.text;
      return running(() => agent.submit(message));
    },
    resume: () => running(() => agent.resume()),
    async startSchedules() {
      await agent.startSchedules();
      isScheduled = ticking((await agent.status()).schedules).length > 0;
      if (isHeeding) return;
      isHeeding = true;
      void heed().catch((error: unknown) => {
        if (isSessionFailure(error)) fail(error);
      });
    },
    async pauseSchedules() {
      await agent.pauseSchedules();
      noteSchedules(false);
    },
    async markFigures() {
      if (!isRunning) await mark();
    },
    async setThinking(chosen) {
      await agent.setThinking(chosen);
      level = { ...level, chosen, inEffect: chosen };
    },
    figures: async (wanted) => ({ ...(await agent.figures(wanted)), measured: measured ?? measureProcess(since) }),
  };

  return {
    conversation,
    isRunning: () => isRunning,
    isBusy: () => isBusy,
    isScheduled: () => isScheduled,
    outcome: () => outcome,
    see: (through: EntryId) => void (seenThrough = through),
    wasSeen: () => endedAt !== undefined && seenThrough !== undefined && seenThrough >= endedAt,
    told: () => void (isTold = true),
    wasTold: () => isTold,
    thinking: () => level,
    followJobs() {
      const run = ++latest;
      isBusy = true;
      void quiet()
        .catch(() => {})
        .then(async () => {
          if (!(await settle(run))) return;
          isBusy = false;
          onIdle();
        });
    },
    prompt: () => prompt,
    startedAt: () => startedAt,
    async stop() {
      await agent.stopJobs("user");
      await agent.abort();
      await agent.waitUntilIdle();
    },
  };
}

function outcomeOf(failure: RunFailure | undefined): Outcome {
  if (!failure) return { kind: "finished" };
  if (failure.reason === "aborted") return { kind: "stopped" };
  return { kind: "failed", reason: failureLine(failure) };
}

export type HostedConversation = ReturnType<typeof hostedConversation>;
