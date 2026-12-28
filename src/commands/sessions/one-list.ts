import { basename, dirname, join } from "node:path";
import type { App } from "~/app.ts";
import { screenChanges } from "~/commands/screen-changes.ts";
import {
  folderOf,
  type Gathered,
  lastSaid,
  listRows,
  sessionsElsewhere,
  sessionsHere,
  tagsFor,
  withLiveStates,
} from "~/commands/sessions/list-rows.ts";
import { deletionFailure, noSessions } from "~/commands/sessions/session-list.ts";
import { bringHere, broughtTask } from "~/commands/tasks/bring-here.ts";
import { carryOut, stopOrRemove } from "~/commands/tasks/task-actions.ts";
import { type TaskChoice, visitFor, visitSession } from "~/commands/tasks/task-visit.ts";
import { NO_TASKS } from "~/commands/tasks/task-words.ts";
import type { Visit } from "~/commands/chat/stay.ts";
import type { RowTarget, TaskAnswer, TaskRow } from "~/console/prompts/task-list.ts";
import { deleteSession } from "~/sessions/delete-session.ts";
import { isGlobalSession, type Place } from "~/sessions/place.ts";
import { describeFailure } from "~/support/interrupt.ts";
import { isUnderWay, listTasks } from "~/tasks/state.ts";
import { openTaskStore } from "~/tasks/store.ts";

const REFRESH_MS = 1000;

export type Asked = { place: Place; openId?: string; startsAt: "current" | "task" };

type SessionTarget = Extract<RowTarget, { kind: "session" }>;

export type Picked = { kind: "session"; target: SessionTarget; title: string } | { kind: "task"; choice: TaskChoice };

export async function chooseFromList(app: App, { place, openId, startsAt }: Asked): Promise<Picked | undefined> {
  const store = openTaskStore(app.home);
  const gather = async (here: Gathered["sessions"]): Promise<Gathered> => {
    const tasks = await listTasks(store);
    const sessions = [...(await withLiveStates(store, here)), ...(await sessionsElsewhere(app, store, place))];
    const unread = new Set(tasks.flatMap(({ record }) => (store.isSeen(record.id) ? [] : record.id)));
    return { tasks, sessions, tagOf: tagsFor(place), saidAt: lastSaid(tasks, sessions, place), unread };
  };
  let here = await sessionsHere(place);
  let gathered = await gather(here);
  let refused: string | undefined;
  let done: string | undefined;
  let unread: string | undefined;
  const changes = screenChanges();
  const deleted = new Set<string>();
  const listed = () =>
    listRows(gathered, { app, place, openId }).filter(
      ({ target }) => target.kind !== "session" || !deleted.has(target.id),
    );
  let shown = listed();
  const rows = () => shown;
  const empty = startsAt === "task" ? NO_TASKS : noSessions(place);
  if (rows().length === 0) return void app.terminal.note(empty);

  function update(change: () => Promise<unknown>) {
    changes.add(
      async () => {
        await change();
        gathered = await gather(here);
        shown = listed();
        unread = undefined;
      },
      (error) => (unread = describeFailure(error)),
    );
  }

  function removeSession(target: SessionTarget) {
    const title = here.find((session) => session.id === target.id)?.title ?? target.id;
    const deletion = deleteSession(place, target.id);
    if (deletion.kind === "deleted") done = `Deleted: ${title}`;
    else refused = deletionFailure(deletion, title);
    if (deletion.kind !== "refused" && deletion.kind !== "busy") deleted.add(target.id);
    here = here.filter((session) => !deleted.has(session.id));
    shown = listed();
  }

  async function stopTask(target: RowTarget) {
    const listed = { store, tasks: () => gathered.tasks };
    await stopOrRemove(listed, target).catch((error: unknown) => void (refused = describeFailure(error)));
  }

  function remove(target: RowTarget) {
    refused = undefined;
    done = undefined;
    if (target.kind === "session") removeSession(target);
    else update(() => stopTask(target));
  }

  const startAt = (row: TaskRow) =>
    startsAt === "task" ? row.target.kind === "task" : row.status.split(" · ").includes("current");

  let refreshing: Timer | undefined;
  const answer = await app.terminal
    .listTasks(
      {
        title: place.kind === "global" ? "Global sessions" : "Sessions",
        empty,
        rows,
        filters: true,
        startAt: () => (rows().find(startAt) ?? rows()[0])?.target,
        footnote: () => done,
        problem: () => refused ?? unread,
        confirm: remove,
        isOver: () => deleted.size > 0 && rows().length === 0,
      },
      (paint) => {
        changes.paintWith(paint);
        refreshing = setInterval(() => changes.isIdle() && update(async () => {}), REFRESH_MS);
      },
    )
    .finally(() => {
      clearInterval(refreshing);
      return changes.close();
    });
  if (answer.kind === "closed") {
    if (done !== undefined && rows().length === 0) app.terminal.note(`${done} · no sessions left`);
    return undefined;
  }
  return picked(app, answer, gathered);
}

async function picked(app: App, answer: Exclude<TaskAnswer, { kind: "closed" }>, gathered: Gathered) {
  const { tasks, sessions, tagOf } = gathered;
  const titleAt = (id: string) => sessions.find((session) => session.id === id)?.title;
  const { target } = answer;
  if (target.kind === "session") {
    return { kind: "session", target, title: titleAt(target.id) ?? target.id } satisfies Picked;
  }
  const taken = target.kind === "task" && answer.kind === "open" && tasks.find((task) => task.record.id === target.id);
  if (taken && !isUnderWay(taken.state) && tagOf(taken.record.session) === "other tab") {
    const { session, title } = taken.record;
    const id = basename(session);
    const of = { kind: "session", id, directory: dirname(session), isLive: false } as const;
    return { kind: "session", target: of, title: titleAt(id) ?? title } satisfies Picked;
  }
  const listed = { store: openTaskStore(app.home), tasks: () => tasks };
  const choice = await carryOut(app, listed, answer);
  return choice && ({ kind: "task", choice } satisfies Picked);
}

export const STILL_WORKING = "Still working in the other tab";

export type Destination =
  { kind: "visit"; visit: Visit } | { kind: "chosen"; id: string; title: string; draft?: string } | { kind: "held" };

const sessionPathOf = (chosen: Picked) =>
  chosen.kind === "task" ? chosen.choice.record.session : join(chosen.target.directory, chosen.target.id);

type Where = { openId?: string; takesDraft?: boolean };

export async function destinationOf(
  app: App,
  place: Place,
  chosen: Picked,
  { openId, takesDraft = false }: Where = {},
): Promise<Destination> {
  if (openId !== undefined && sessionPathOf(chosen) === join(place.sessions, openId)) {
    return { kind: "chosen", id: openId, title: "" };
  }
  if (chosen.kind === "task") {
    return { kind: "visit", visit: await visitFor(app, await broughtTask(app, chosen.choice)) };
  }
  const { id, directory } = chosen.target;
  const path = join(directory, id);
  const isHere = directory === place.sessions;
  const brought = await bringHere(app, path, { takesDraft: takesDraft || !isHere });
  if (brought.kind === "held") return brought;
  if (brought.kind === "task") {
    return { kind: "visit", visit: await visitFor(app, { kind: "open", record: brought.record }) };
  }
  const { draft } = brought;
  if (isHere) return { kind: "chosen", id, title: chosen.title, draft };
  const elsewhere = folderOf(app.home.directory, directory)!;
  const kind = isGlobalSession(path) ? "global" : "folder";
  const visit = await visitSession(app, kind, path, { enter: () => process.chdir(elsewhere) });
  return { kind: "visit", visit: draft ? { ...visit, draft: { text: draft, isRunning: false } } : visit };
}
