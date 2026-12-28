import { readdirSync, readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import type { App } from "~/app.ts";
import { age } from "~/commands/sessions/session-list.ts";
import { inMinutes, taskGroups } from "~/commands/tasks/task-rows.ts";
import { stateName } from "~/commands/tasks/task-words.ts";
import { underHome } from "~/config/home.ts";
import { formatCost } from "~/console/measurements.ts";
import type { TaskRow } from "~/console/prompts/task-list.ts";
import { clean } from "~/console/rendering/clean.ts";
import { cut } from "~/console/rendering/cut.ts";
import { currentSessionNow } from "~/sessions/current-session.ts";
import { hostAddress } from "~/sessions/host-address.ts";
import { listSessions, readableSummary } from "~/sessions/list-sessions.ts";
import { globalDirectory, type Place } from "~/sessions/place.ts";
import { isSessionId, sessionIds } from "~/sessions/session-ids.ts";
import { isSessionRunning } from "~/sessions/session-lock.ts";
import { sessionName } from "~/sessions/session-name.ts";
import { summarizeSession } from "~/sessions/session-summary.ts";
import { currentTab } from "~/sessions/tab.ts";
import { tabSessions } from "~/sessions/tab-sessions.ts";
import { askHost } from "~/tasks/protocol.ts";
import { isAsking, isUnderWay, type Task } from "~/tasks/state.ts";
import type { TaskStore } from "~/tasks/store.ts";

const OTHER_FOLDERS = "Other folders";

type Live = "working" | "waiting for you" | undefined;

export type ListedRow = {
  id: string;
  directory: string;
  folder?: string;
  title: string;
  lastActivity: number;
  live: Live;
};

export type Gathered = {
  tasks: Task[];
  sessions: ListedRow[];
  tagOf: (session: string) => Tag | undefined;
  saidAt: ReadonlyMap<string, number>;
  unread: ReadonlySet<number>;
};

type Tag = "other tab" | "current";

async function liveState(store: TaskStore, path: string): Promise<Live> {
  if (!isSessionRunning(path)) return undefined;
  const socket = hostAddress(path);
  if (socket === undefined) return "working";
  try {
    const { state, asking } = await askHost(store.socketPath(socket), { kind: "ping" });
    if (asking) return "waiting for you";
    return state === "running" ? "working" : undefined;
  } catch {
    return "working";
  }
}

const titleIn = (title: string) => cut(clean(title), 200);

export async function sessionsHere(place: Place): Promise<ListedRow[]> {
  const listed = await listSessions(place);
  return listed.map(({ id, title, name, lastActivity }) => ({
    id,
    directory: place.sessions,
    title: titleIn(name ?? title),
    lastActivity,
    live: undefined,
  }));
}

export async function withLiveStates(store: TaskStore, sessions: ListedRow[]) {
  return Promise.all(
    sessions.map(async (session) => ({
      ...session,
      live: await liveState(store, join(session.directory, session.id)),
    })),
  );
}

export function folderOf(home: string, directory: string) {
  if (directory === globalDirectory({ directory: home })) return process.cwd();
  try {
    return readFileSync(join(directory, "folder"), "utf8");
  } catch {
    return undefined;
  }
}

function runningIn(directory: string) {
  return readdirSync(directory)
    .filter((name) => name.endsWith(".lock") && isSessionId(basename(name, ".lock")))
    .map((name) => basename(name, ".lock"))
    .filter((id) => isSessionRunning(join(directory, id)));
}

export async function sessionsElsewhere(app: App, store: TaskStore, place: Place) {
  const home = app.home.directory;
  const directories = readdirSync(home, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => join(home, entry.name))
    .filter((directory) => directory !== place.sessions);
  const found = directories.flatMap((directory) => {
    const folder = folderOf(home, directory);
    return folder === undefined ? [] : runningIn(directory).map((id) => ({ directory, folder, id }));
  });
  const rows = await Promise.all(
    found.map(async ({ directory, folder, id }) => {
      const path = join(directory, id);
      const summary = summarizeSession(path);
      const live = summary && (await liveState(store, path));
      if (!summary || !live) return [];
      const title = titleIn(sessionName(path) ?? summary.title);
      return [{ id, directory, folder, title, lastActivity: summary.lastActivity, live }];
    }),
  );
  return rows.flat();
}

export function tagsFor(place: Place): Gathered["tagOf"] {
  const known = new Map<string, ReturnType<typeof tabSessions>>();
  const tab = currentTab();
  return (path: string) => {
    const directory = dirname(path);
    const tabs = known.get(directory) ?? tabSessions(directory, tab);
    known.set(directory, tabs);
    const id = basename(path);
    if (tabs.others.has(id)) return "other tab";
    if (directory !== place.sessions) return undefined;
    return id === (tabs.mine ?? currentSessionNow(directory, sessionIds(directory))) ? "current" : undefined;
  };
}

const briefOf = (...parts: (string | undefined)[]) => parts.filter(Boolean).join(" · ");

function taskWord({ record, state }: Task) {
  if (isAsking(state)) return "waiting for you";
  switch (state.kind) {
    case "running":
      return `working ${inMinutes(record.startedAt)}`;
    case "finished":
      return `done ${clockOf(state.at)}`;
    case "failed":
    case "stopped":
      return `${state.kind} ${clockOf(state.at)}`;
    case "waiting":
    case "notResponding":
    case "interrupted":
      return stateName(state);
    default:
      return state satisfies never;
  }
}

const clockOf = (at: number) => new Date(at).toTimeString().slice(0, 5);

type Group = { rows: TaskRow[]; isLive: boolean; at: number; isElsewhere: boolean };

export function lastSaid(tasks: readonly Task[], sessions: readonly ListedRow[], place: Place) {
  const said = new Map(sessions.map((session) => [join(session.directory, session.id), session.lastActivity]));
  for (const { record, state } of tasks) {
    const { session } = record;
    if (isUnderWay(state) || said.has(session) || dirname(session) === place.sessions) continue;
    said.set(session, readableSummary(session)?.lastActivity ?? 0);
  }
  return said;
}

type Shown = { app: App; place: Place; openId?: string };

function oneForEachSession({ tasks, saidAt, unread }: Gathered, isElsewhere: (session: string) => boolean) {
  const shown = new Map<string, Task>();
  for (const task of tasks.toSorted((one, other) => rank(one) - rank(other) || one.record.id - other.record.id)) {
    const { record, state } = task;
    const isSaidSince = "at" in state && (saidAt.get(record.session) ?? 0) > state.at;
    const isListed = !isElsewhere(record.session) || unread.has(record.id);
    if (isUnderWay(state) || (!isSaidSince && isListed)) shown.set(record.session, task);
    else shown.delete(record.session);
  }
  return shown;
}

const rank = ({ state }: Task) => Number(isUnderWay(state));

export function listRows(gathered: Gathered, { app, place, openId }: Shown): TaskRow[] {
  const { sessions, tagOf } = gathered;
  const isElsewhere = (session: string) => dirname(session) !== place.sessions;
  const tasked = oneForEachSession(gathered, isElsewhere);
  const shownTasks = gathered.tasks.filter((task) => tasked.get(task.record.session) === task);
  const groups = taskGroups(shownTasks, app.clock.now(), (task) => {
    const { record, state } = task;
    const brief = briefOf(taskWord(task), tagOf(record.session));
    const cost = "figures" in state ? formatCost(state.figures?.cost) : undefined;
    const folder = isElsewhere(record.session) ? underHome(record.folder) : undefined;
    return {
      status: briefOf(brief, record.startedBy && "agent", folder, cost),
      keeps: Bun.stringWidth(brief),
    };
  }).map((rows, at): Group => {
    const { record, state } = shownTasks[at]!;
    const when = "at" in state ? state.at : record.startedAt;
    const isTaken = !isUnderWay(state) && tagOf(record.session) === "other tab";
    return {
      rows: isTaken ? rows.map((row, at) => (at === 0 ? { ...row, entry: "open" as const } : row)) : rows,
      isLive: isUnderWay(state),
      at: when,
      isElsewhere: isElsewhere(record.session),
    };
  });
  const alone = sessions
    .filter((session) => !tasked.has(join(session.directory, session.id)))
    .map((session): Group => {
      const { id, directory, folder, title, lastActivity, live } = session;
      const path = join(directory, id);
      const brief = briefOf(live ?? age(lastActivity), tagOf(path));
      const other = folder === undefined ? undefined : underHome(folder);
      const row: TaskRow = {
        target: { kind: "session", id, directory, isLive: live !== undefined },
        title,
        status: briefOf(brief, other),
        keeps: Bun.stringWidth(brief),
        state: "open",
        ...(id === openId && { cannotDelete: "open now" }),
        ...(folder !== undefined && { cannotDelete: "working" }),
      };
      return { rows: [row], isLive: live !== undefined, at: lastActivity, isElsewhere: folder !== undefined };
    });
  return [...groups, ...alone]
    .sort((one, other) => Number(one.isElsewhere) - Number(other.isElsewhere) || order(one, other))
    .flatMap(({ rows, isElsewhere }) => (isElsewhere ? rows.map((row) => ({ ...row, section: OTHER_FOLDERS })) : rows));
}

const order = (one: Group, other: Group) => Number(other.isLive) - Number(one.isLive) || other.at - one.at;
