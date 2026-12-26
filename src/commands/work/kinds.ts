import { COMMAND_NAME } from "~/config/name.ts";
import type { App } from "~/app.ts";
import { HERE } from "~/commands/tasks/task-actions.ts";
import { inMinutes, scheduleRow, taskRows } from "~/commands/tasks/task-rows.ts";
import type { Snapshot } from "~/commands/work/snapshot.ts";
import { shortPath } from "~/console/tool-paths.ts";
import { activityWords } from "~/console/components/agent-rows.ts";
import type { TaskRow } from "~/console/prompts/task-list.ts";
import { clean } from "~/console/rendering/clean.ts";
import { type WorkCounts, type WorkKind, WORK_WORDS } from "~/console/work/kinds.ts";
import { counted } from "~/support/counted.ts";
import { isAsking, isUnderWay, type Task } from "~/tasks/state.ts";

export type Listing = Snapshot & { all: Task[] };

type Entry = {
  count: (snapshot: Snapshot) => number;
  rows: (listing: Listing, app: App) => TaskRow[];
};

const MOST_ENDED = 5;

function listed(all: Task[]) {
  const underWay = all.filter((task) => isUnderWay(task.state));
  const ended = all.filter((task) => !isUnderWay(task.state)).toSorted((a, b) => b.record.id - a.record.id);
  return { shown: [...underWay, ...ended.slice(0, MOST_ENDED)], more: Math.max(0, ended.length - MOST_ENDED) };
}

export function moreEnded({ all }: Listing) {
  const { more } = listed(all);
  return more > 0 ? `${counted(more, "more ended task")}: ${COMMAND_NAME} tasks` : undefined;
}

const KINDS = {
  agent: {
    count: ({ agents }) => agents.length,
    rows: ({ agents }) =>
      agents.map(({ id, kind, title, isWaiting, steps: count, activity }) => {
        const doing = activity && activityWords({ ...activity, target: shortPath(activity.target) });
        const followed = [...(count === undefined ? [] : [counted(count, "step")]), ...(doing ? [doing] : [])];
        return {
          target: { kind: "agent", id },
          lead: kind,
          title,
          status: isWaiting ? "waiting for a free place" : clean(followed.join(" · ")),
          state: "under",
        };
      }),
  },
  command: {
    count: ({ commands }) => commands.length,
    rows: ({ commands }) =>
      commands.map(({ id, title, startedAt }) => ({
        target: { kind: "command", job: id },
        title: clean(title),
        status: inMinutes(startedAt),
        state: "under",
      })),
  },
  terminal: {
    count: ({ terminals }) => terminals.length,
    rows: ({ terminals }) =>
      terminals.map(({ id, title, startedAt }) => ({
        target: { kind: "terminal", task: HERE, job: id, isHere: true },
        title: clean(title.replace(" · ", " ")),
        status: inMinutes(startedAt),
        state: "under",
      })),
  },
  schedule: {
    count: ({ own }) => own.schedules.length,
    rows: ({ own }, app) => own.schedules.map((schedule) => scheduleRow(HERE, schedule, app.clock.now())),
  },
  task: {
    count: ({ tasks }) => tasks.length,
    rows: ({ all }, app) =>
      listed(all)
        .shown.flatMap((task) => taskRows(task, app.clock.now()))
        .map((row) => (row.target.kind === "task" ? { ...row, title: `#${row.target.id} ${row.title}` } : row)),
  },
} satisfies Record<WorkKind, Entry>;

export function workRows(app: App, listing: Listing): TaskRow[] {
  return (Object.keys(WORK_WORDS) as WorkKind[]).flatMap((kind) =>
    KINDS[kind].rows(listing, app).map((row, at) => ({
      ...row,
      label: "",
      heading: at === 0 ? WORK_WORDS[kind].heading : undefined,
    })),
  );
}

export function countsOf(snapshot: Snapshot): WorkCounts {
  const counted = (Object.keys(KINDS) as WorkKind[]).map((kind) => [kind, KINDS[kind].count(snapshot)]);
  const waiting = snapshot.tasks.filter(({ state }) => isAsking(state)).length;
  return { ...Object.fromEntries(counted), waiting };
}
