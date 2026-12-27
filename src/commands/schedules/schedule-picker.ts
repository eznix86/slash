import { join } from "node:path";
import { clockTime } from "~/agent/schedules/when.ts";
import type { Conversation } from "~/agent/conversation.ts";
import type { App } from "~/app.ts";
import { screenChanges } from "~/commands/screen-changes.ts";
import { hasWork, leaveQuestion, NO_WORK, workIn } from "~/commands/chat/leaving.ts";
import {
  folderShown,
  readAgain,
  removeSchedule,
  type SavedSchedule,
  savedSchedules,
} from "~/commands/schedules/saved-schedules.ts";
import { MOST_FAILURES } from "~/agent/schedules/due.ts";
import type { RowTarget, TaskRow } from "~/console/prompts/task-list.ts";
import { COMMAND_NAME } from "~/config/name.ts";
import { clean } from "~/console/rendering/clean.ts";
import { messageOf } from "~/support/message-of.ts";

const NO_SCHEDULES = `No schedules. Ask the agent for one in ${COMMAND_NAME} -i.`;

export type OpenHere = {
  sessions: string;
  sessionId: string;
  conversation: Conversation;
  stopsOnLeaving: boolean;
};

export function nextShown({ next }: SavedSchedule, now: number) {
  switch (next.kind) {
    case "at":
      return `next ${clockTime(next.at, now)}`;
    case "paused":
      return "paused";
    case "failedOut":
      return `paused after ${MOST_FAILURES} failures`;
  }
}

export async function chooseSchedule(app: App, here?: OpenHere) {
  const ownSession = here && join(here.sessions, here.sessionId);
  let saved = await savedSchedules(app, ownSession);
  if (saved.length === 0) return void app.terminal.note(NO_SCHEDULES);
  const work = here?.stopsOnLeaving ? await here.conversation.status().then(workIn) : NO_WORK;
  let problem: string | undefined;
  const changes = screenChanges();

  const found = (target: RowTarget) =>
    target.kind === "saved" ? saved.find((one) => one.id === target.schedule) : undefined;

  async function remove(target: RowTarget) {
    problem = undefined;
    const schedule = found(target);
    if (!schedule) return;
    if (here && schedule.session === ownSession) await here.conversation.removeSchedule(schedule.id);
    else await removeSchedule(app, schedule);
    saved = await readAgain(app, saved, schedule.session, ownSession);
  }

  const rowOf = (schedule: SavedSchedule): TaskRow => ({
    target: { kind: "saved", schedule: schedule.id },
    title: clean(schedule.title),
    status: `${schedule.when} · ${nextShown(schedule, app.clock.now())} · ${folderShown(schedule)}`,
    state: "open",
  });

  const answer = await app.terminal.listTasks(
    {
      title: "Schedules",
      empty: NO_SCHEDULES,
      rows: () => saved.map(rowOf),
      problem: () => problem,
      confirm(target) {
        changes.add(
          () => remove(target),
          (error) => (problem = messageOf(error)),
        );
      },
      leaving: () => (hasWork(work) ? leaveQuestion("Enter", work, { canKeep: false }) : undefined),
    },
    changes.paintWith,
  );
  await changes.close();
  return answer.kind === "closed" ? undefined : found(answer.target);
}
