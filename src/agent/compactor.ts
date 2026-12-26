import { BACKGROUND_CONTEXT, type Context } from "@earendil-works/chord/context";
import { getPromptCacheTtlMs } from "@earendil-works/pi-ai";
import type { Models } from "@earendil-works/pi-ai/models";
import {
  CompactionTask,
  type Conversation,
  type EntryId,
  type Harness,
  LiveDoc,
  type SubmissionId,
  type TaskId,
} from "@earendil-works/pi-durable";
import type { createConversationJobs } from "~/agent/jobs/conversation-jobs.ts";
import type { CompactionOutcome, CompactionRequest } from "~/agent/compaction-outcome.ts";
import { type CompactionSize, compactionSize, latestRequest } from "~/agent/context-size.ts";
import { type IdlePlan, planIdle } from "~/agent/idle-plan.ts";
import type { QuestionDesk } from "~/agent/questions/desk.ts";
import type { ModelChoice } from "~/config/settings.ts";
import type { Clock } from "~/support/clock.ts";

export type CompactorOptions = {
  harness: () => Harness;
  root: () => Conversation;
  jobs: () => ReturnType<typeof createConversationJobs>;
  desk: QuestionDesk;
  models: Models;
  model: ModelChoice;
  clock: Clock;
  idleAbove: () => Promise<number | "off">;
};

type Task = TaskId<{ submissionId?: SubmissionId }>;

type Halt = "stopped" | "replaced";

type Running = { kind: CompactionRequest["kind"]; task?: Task; halted?: Halt };

export function createCompactor(options: CompactorOptions) {
  const { harness, root, jobs, desk, models, model, clock, idleAbove } = options;
  let spentOnSummaries = 0;
  let running: Running | undefined;
  let handled: EntryId | undefined;
  let unclaimed: { dollars: number; after: EntryId }[] = [];
  const prices = new Map<EntryId, number>();

  async function entriesNow(context: Context) {
    const watch = await root().watch(context);
    const { entries } = watch.value;
    await watch.stop();
    return entries;
  }

  async function isBusy(context: Context) {
    if (running) return true;
    const live = await harness().snapshot(LiveDoc, root().id, context);
    if (live?.run !== undefined || live?.compactions !== undefined) return true;
    const { jobs: underWay, isTelling } = await jobs().status(undefined, context);
    if (underWay.length > 0 || isTelling) return true;
    return (await desk.pending(undefined, context)).length > 0;
  }

  async function idlePlan(context: Context): Promise<{ plan: IdlePlan; entry?: EntryId }> {
    const threshold = await idleAbove();
    const found = models.getModel(model.provider, model.modelId);
    const latest = latestRequest(await entriesNow(context));
    const isOfThisModel = latest?.model.provider === model.provider && latest.model.modelId === model.modelId;
    const request = isOfThisModel ? latest : undefined;
    const plan = planIdle({
      threshold,
      cacheLifeMs: found && getPromptCacheTtlMs(found, { cacheRetention: "long" }),
      request: request?.entry === handled ? undefined : request,
      isBusy: await isBusy(context),
      now: clock.now(),
    });
    return { plan, entry: request?.entry };
  }

  async function start(request: CompactionRequest, context: Context): Promise<Task> {
    switch (request.kind) {
      case "asked":
        return root().compact(request.instructions, context);
      case "idle": {
        const task = await harness().commit(
          (tx) =>
            tx.createTask(
              CompactionTask,
              { reason: "manual" },
              {
                ownership: { kind: "conversation" },
                conversationId: root().id,
                background: true,
                abandonOnRestart: true,
              },
            ),
          context,
        );
        harness().resume();
        return task;
      }
    }
  }

  async function finished(task: Task, context: Context) {
    const { state } = await harness().waitForTask(task, context);
    if (state.status !== "terminal") return { kind: "failed", reason: "The summary did not end" } as const;
    const { outcome } = state;
    if (outcome.status === "aborted") return { kind: "stopped" } as const;
    if (outcome.status !== "completed") {
      const reason = outcome.status === "orphaned" ? outcome.reason : outcome.error.message;
      return { kind: "failed", reason } as const;
    }
    const { submissionId } = outcome.result;
    if (submissionId === undefined) return { kind: "nothing" } as const;
    const placed = await (await harness().submission(submissionId, context))!.wait(context);
    if (placed.status === "unanswered" || placed.entry === undefined) return { kind: "stale" } as const;
    return { kind: "placed", entry: placed.entry } as const;
  }

  async function halt(one: Running, why: Halt, context: Context) {
    one.halted = why;
    if (one.task !== undefined) await harness().abortTask(one.task, context);
  }

  async function run(request: CompactionRequest, context: Context): Promise<CompactionOutcome> {
    const previous = running;
    const mine: Running = { kind: request.kind };
    running = mine;
    try {
      if (previous?.kind === "idle") await halt(previous, "replaced", context);
      const newest = (await entriesNow(context)).at(-1)?.id;
      if (newest === undefined) return { kind: "nothing" };
      if (mine.halted) return { kind: mine.halted };
      const spentBefore = spentOnSummaries;
      mine.task = await start(request, context);
      if (mine.halted) await halt(mine, mine.halted, context);
      const end = await finished(mine.task, context);
      if (end.kind === "stopped") return { kind: mine.halted ?? "stopped" };
      if (end.kind !== "placed") return end;
      const size = await compactionSize(root(), { from: newest, to: end.entry }, context);
      const cost = spentOnSummaries - spentBefore;
      return { kind: "compacted", reason: request.kind, ...size, ...(cost > 0 ? { cost } : {}) };
    } finally {
      if (running === mine) running = undefined;
    }
  }

  async function stop(context: Context) {
    if (running) await halt(running, "stopped", context);
  }

  function priceOf(summary: EntryId) {
    const known = prices.get(summary);
    if (known !== undefined) return known;
    const paid = unclaimed.filter(({ after }) => after < summary);
    unclaimed = unclaimed.filter((one) => !paid.includes(one));
    const price = paid.reduce((total, { dollars }) => total + dollars, 0);
    prices.set(summary, price);
    return price;
  }

  return {
    stop,
    async stopAll(context: Context) {
      const live = await harness().snapshot(LiveDoc, root().id, context);
      const listed = live?.compactions ?? [];
      await Promise.all([stop(context), ...listed.map(({ taskId }) => harness().abortTask(taskId, context))]);
    },
    isSummarizingIdle: () => running?.kind === "idle",
    async measured(from: EntryId, to: EntryId, context: Context): Promise<CompactionSize> {
      const size = await compactionSize(root(), { from, to }, context);
      const cost = priceOf(to);
      return cost > 0 ? { ...size, cost } : size;
    },
    async compact(request: CompactionRequest, context: Context): Promise<CompactionOutcome> {
      switch (request.kind) {
        case "asked":
          return run(request, context);
        case "idle": {
          const { plan, entry } = await idlePlan(context);
          if (plan.kind !== "due") return { kind: "notDue" };
          handled = entry;
          return run(request, context);
        }
      }
    },
    async idleDue(context: Context) {
      const { plan } = await idlePlan(context);
      switch (plan.kind) {
        case "never":
          return undefined;
        case "wait":
          return plan.until;
        case "due":
          return clock.now();
        default:
          return plan satisfies never;
      }
    },
    async summarized(dollars: number) {
      spentOnSummaries += dollars;
      if (running?.kind === "idle") await desk.exempt(dollars);
      if (running) return;
      const after = (await entriesNow(BACKGROUND_CONTEXT)).at(-1)?.id;
      if (after !== undefined) unclaimed.push({ dollars, after });
    },
  };
}

export type Compactor = ReturnType<typeof createCompactor>;
