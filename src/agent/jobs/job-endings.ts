import type { Context } from "@earendil-works/chord/context";
import type { Conversation, Harness, TaskId } from "@earendil-works/pi-durable";
import { endJob, isPending, type Job, jobsOf, type Stopper } from "~/agent/jobs/jobs.ts";
import type { JobLogs } from "~/agent/jobs/logs.ts";
import { tellEndings } from "~/agent/jobs/notices.ts";
import { infoOf, type JobInfo } from "~/agent/jobs/status.ts";

export type JobEndingsOptions = {
  harness: () => Harness;
  root: () => Conversation;
  logs: JobLogs;
  allJobs: (context: Context) => Promise<Job[]>;
};

export function jobEndings({ harness, root, logs, allJobs }: JobEndingsOptions) {
  let interrupted: TaskId[] = [];
  const watched = new Set<TaskId>();

  async function endDead(task: TaskId, context: Context) {
    const { state } = await harness().waitForTask(task, context);
    await harness().commit(async (tx) => {
      const job = (await jobsOf(tx, root().id)).jobs.find((one) => one.task === task);
      if (!job || !isPending(job)) return;
      const fault = state.status === "terminal" && state.outcome.status === "faulted" ? state.outcome.error : undefined;
      const how = job.stop
        ? ({ kind: "stopped", by: job.stop } as const)
        : ({ kind: "failed", reason: fault?.message ?? "its task ended early" } as const);
      endJob(job, how, Date.now());
      await tellEndings(tx, root(), logs);
    }, context);
  }

  return {
    isInterrupted: (task: TaskId) => interrupted.includes(task),

    async watchTasks(context: Context) {
      for (const { task } of (await allJobs(context)).filter(isPending)) {
        if (watched.has(task) || interrupted.includes(task)) continue;
        watched.add(task);
        void endDead(task, context).catch(() => {});
      }
    },

    async noteInterrupted(context: Context) {
      const pending = (await allJobs(context)).filter((job) => job.kind === "command" && isPending(job));
      interrupted = pending.map((job) => job.task);
    },

    async tellInterrupted(context: Context) {
      const tasks = interrupted;
      if (tasks.length === 0) return;
      harness().resume();
      await Promise.all(tasks.map((task) => harness().waitForTask(task, context)));
      interrupted = [];
    },

    async stop(by: Stopper, only: (job: Job) => boolean, context: Context): Promise<JobInfo[]> {
      const stopped = (await allJobs(context)).filter((job) => job.state.kind === "running" && only(job));
      if (stopped.length === 0) return [];
      await harness().commit(async (tx) => {
        const doc = await jobsOf(tx, root().id);
        for (const job of doc.jobs) if (stopped.some((one) => one.id === job.id)) job.stop = by;
      }, context);
      await Promise.all(
        stopped.map(async ({ task }) => {
          await harness().abortTask(task, context);
          await endDead(task, context);
        }),
      );
      return stopped.map(infoOf);
    },
  };
}
