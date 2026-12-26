import type { Context } from "@earendil-works/chord/context";
import {
  AssistantEntry,
  type Conversation,
  type EntryRecord,
  type Harness,
  LiveDoc,
  type TaskId,
} from "@earendil-works/pi-durable";
import { createChanges } from "~/agent/changes.ts";
import { currentMachine, CurrentMachineDoc } from "~/agent/machines/current.ts";
import { type Job, JobsDoc } from "~/agent/jobs/jobs.ts";
import { SCHEDULE_NOTE, WAKING_NOTICE } from "~/agent/jobs/notices.ts";
import { type ConversationStatus, infoOf, type JobInfo } from "~/agent/jobs/status.ts";
import type { Schedules } from "~/agent/schedules/schedules.ts";
import { isSessionFailure } from "~/agent/session-failure.ts";

export type ConversationStatusOptions = {
  harness: () => Harness;
  root: () => Conversation;
  schedules: Pick<Schedules, "status" | "observe">;
  beside: () => JobInfo[];
  allJobs: (context: Context) => Promise<Job[]>;
  isInterrupted: (task: TaskId) => boolean;
};

export function conversationStatus(options: ConversationStatusOptions) {
  const { harness, root, schedules, beside, allJobs, isInterrupted } = options;
  const changes = createChanges();
  let entries: readonly EntryRecord[] = [];

  async function compute(context: Context): Promise<ConversationStatus> {
    const scheduled = await schedules.status(context);
    const all = await allJobs(context);
    const live = await harness().snapshot(LiveDoc, root().id, context);
    const machine = await currentMachine(harness(), root().id, context);
    const newest = (kind: string) => entries.findLast((entry) => entry.kind === kind)?.id;
    const noticed = newest(WAKING_NOTICE);
    const noted = newest(SCHEDULE_NOTE);
    const answered = newest(AssistantEntry.kind);
    return {
      jobs: [...all.filter((job) => job.state.kind === "running" && !isInterrupted(job.task)).map(infoOf), ...beside()],
      isRunning: live?.run !== undefined,
      schedules: scheduled,
      isTelling: all.some((job) => job.state.kind === "ended" && !job.state.isTold),
      ...(noticed === undefined ? {} : { noticed }),
      ...(noted === undefined ? {} : { noted }),
      ...(answered === undefined ? {} : { answered }),
      ...(machine === undefined ? {} : { machine: machine.name }),
    };
  }

  const throwSessionFailure = (context: Context) =>
    harness()
      .snapshot(JobsDoc, root().id, context)
      .catch((error: unknown) => {
        if (isSessionFailure(error)) throw error;
      });

  return {
    changed: changes.changed,
    async observe(jobsChanged: () => void, context: Context) {
      const end = changes.close;
      const advance = () => {
        changes.changed();
        jobsChanged();
      };
      await harness().observeDoc(JobsDoc, root().id, { advance, end }, context);
      await schedules.observe(changes.changed, context);
      await harness().observeDoc(LiveDoc, root().id, { advance: changes.changed, end }, context);
      await harness().observeDoc(CurrentMachineDoc, root().id, { advance: changes.changed, end }, context);
      const view = await harness().observeConversation(
        root().id,
        {
          advance(call) {
            if (call.kind === "value") entries = call.value.entries;
            changes.changed();
          },
          end,
        },
        context,
      );
      entries = view.value.entries;
    },
    status: (after: string | undefined, context: Context) =>
      changes.after(
        after,
        () => compute(context),
        () => throwSessionFailure(context),
      ),
  };
}
