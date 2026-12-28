import { FROM_THE_PROGRAM } from "~/agent/jobs/notices.ts";
import type { HostedConversation } from "~/commands/host/hosted-conversation.ts";
import type { Delivery } from "~/jobs/delivery.ts";
import { type JobCopy, openJobCopy } from "~/jobs/job-copy.ts";
import type { CopyPlan } from "~/jobs/plan.ts";
import { messageOf } from "~/support/message-of.ts";
import type { Delivering } from "~/undo/delivered.ts";

export type Doing = "preparing" | "delivering";

export type HostJobOptions = {
  home: string;
  plan: CopyPlan;
  undo: string;
  hidden: () => Promise<string[]>;
  run: Delivering;
  branch: string;
  runs: () => HostedConversation;
  save: (delivery: Delivery) => void;
  tell: (delivery: Delivery) => void;
  onSettled: () => void;
  onBroken: (reason: string) => void;
};

const askToSolve = (paths: string[]) =>
  `${FROM_THE_PROGRAM}\nThe user changed these files while you worked, and they could not be merged: ` +
  `${paths.join(", ")}. Each one in your copy now holds both between conflict markers: "your version" is the ` +
  `user's, "the job's version" is yours. Solve them in your copy so that both changes stand, remove the markers, ` +
  "run the checks again, and end with your report.";

export function hostJob(options: HostJobOptions) {
  const { home, plan, undo, run, branch, runs, save, tell } = options;
  const aborting = new AbortController();
  let copy: JobCopy | undefined;
  let delivery: Delivery | undefined;
  let pending = 0;
  let queue: Promise<void> = Promise.resolve();
  let isSolving = false;
  let isBegun = false;

  const empty = () => ({ folder: plan.original, changed: [], conflicts: [], left: [] }) satisfies Delivery;

  function record(changed: Delivery) {
    delivery = changed;
    save(changed);
  }

  function queued(step: () => Promise<void>) {
    pending++;
    queue = queue
      .then(step)
      .catch((error: unknown) => record({ ...(delivery ?? empty()), note: messageOf(error), copy: plan.copy }))
      .finally(() => {
        if (--pending === 0) options.onSettled();
      });
    return queue;
  }

  async function deliver() {
    if (!copy || aborting.signal.aborted || runs().isBusy()) return;
    if (runs().outcome().kind !== "finished") {
      if (isSolving && delivery) tell(delivery);
      isSolving = false;
      return;
    }
    try {
      const outcome = await copy.deliver({ undo, run, branch, mayAsk: !isSolving });
      record(outcome.delivery);
      isSolving = outcome.unsolved.length > 0;
      if (isSolving && !aborting.signal.aborted) {
        await runs().conversation.submit({ text: askToSolve(outcome.unsolved), delivery: "prompt" });
        return;
      }
    } catch (error) {
      isSolving = false;
      record({
        ...(delivery ?? empty()),
        note: `The changes were not delivered: ${messageOf(error)}`,
        copy: plan.copy,
      });
    }
    if (delivery) tell(delivery);
  }

  return {
    isBusy: () => pending > 0,
    doing: (): Doing | undefined => (pending === 0 ? undefined : isBegun ? "delivering" : "preparing"),
    settled: () => queue,
    abort: () => aborting.abort(),
    start(begin: (failure: string | undefined) => Promise<void>) {
      return queued(async () => {
        let failure: string | undefined;
        try {
          const hidden = await options.hidden();
          copy = await openJobCopy({ home, plan, signal: aborting.signal, hidden });
        } catch (error) {
          failure = messageOf(error).split("\n")[0];
        }
        if (aborting.signal.aborted) return;
        if (failure !== undefined) {
          record({ ...empty(), note: `No copy was made, so the task works in this folder: ${failure}` });
        }
        await begin(failure).catch((error: unknown) => options.onBroken(messageOf(error)));
        isBegun = true;
      });
    },
    idle() {
      if (copy && !runs().isBusy()) void queued(deliver);
    },
    async conclude() {
      await queue;
      if (!copy) return;
      const hasMore = await copy.holdsMore().catch(() => true);
      if (!hasMore) {
        copy.remove();
        if (delivery?.copy !== undefined) record({ ...delivery, copy: undefined });
        return;
      }
      record({ ...(delivery ?? empty()), copy: plan.copy });
    },
  };
}

export type HostJob = ReturnType<typeof hostJob>;
