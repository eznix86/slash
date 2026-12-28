import { statSync } from "node:fs";
import { homedir } from "node:os";
import { resolve } from "node:path";
import { MOST_STARTED, type NewTask, type TaskControls } from "~/agent/tasks/tool.ts";
import type { App } from "~/app.ts";
import { partialOf } from "~/commands/tasks/task-reading.ts";
import { stateName } from "~/commands/tasks/task-words.ts";
import { underHome } from "~/config/home.ts";
import { COMMAND_NAME } from "~/config/name.ts";
import { clean } from "~/console/rendering/clean.ts";
import { cut } from "~/console/rendering/cut.ts";
import { flatten } from "~/console/rendering/one-line.ts";
import { startedByAgent } from "~/sessions/background-sessions.ts";
import type { PlaceKind } from "~/sessions/place.ts";
import { lastExchangeOf } from "~/sessions/session-summary.ts";
import type { TaskRecord } from "~/tasks/record.ts";
import { startTask } from "~/tasks/start-task.ts";
import { isUnderWay, listTasks, type Task, taskOf, type TaskState } from "~/tasks/state.ts";
import { stopTask } from "~/tasks/stop.ts";
import { openTaskStore, type TaskStore } from "~/tasks/store.ts";
import { inWords, type ShownTitle, shownTitles, taskTitle } from "~/commands/tasks/title.ts";

const LONGEST_TITLE = 60;
const LONGEST_ANSWER = 4000;

type Conversation = { session: string; place: PlaceKind; projectFolder?: (folder: string) => string };

const unchanged = (folder: string) => folder;

export function agentTasks(
  { home, terminal }: App,
  { session, place, projectFolder = unchanged }: Conversation,
): TaskControls {
  let starting: Promise<unknown> = Promise.resolve();

  const isOwn = (record: TaskRecord) => record.startedBy?.session === session;

  function started(id: number, title: string) {
    const text =
      `Started task ${id}. The user can follow it with ${COMMAND_NAME} tasks, ` +
      "and is told when it ends. Do not wait for it.";
    return { title: `task ${id}: ${titleShown(title)}`, text };
  }

  async function start({ title, prompt, cwd, folder, model, call }: NewTask) {
    const store = openTaskStore(home);
    const own = store.list().filter(isOwn);
    const known = own.find((record) => record.startedBy?.call === call);
    if (known) return started(known.id, taskTitle(known));
    if (startedByAgent(session)) {
      throw new Error("An agent started this task, so it cannot start tasks. Tell the user.");
    }
    if (own.filter((record) => !record.end && store.isAlive(record.id)).length >= MOST_STARTED) {
      throw new Error(`${MOST_STARTED} tasks that this conversation started still run. Stop one or wait for the user.`);
    }
    const { task: id } = await startTask(store, {
      folder: projectFolder(folder === undefined ? cwd : existingFolder(resolve(cwd, fromHome(folder)))),
      place: folder === undefined ? place : "folder",
      model,
      prompt,
      title,
      startedBy: { session, call },
      intro: () => {},
      warn: terminal.warn,
    });
    const record = store.read(id);
    return started(id, record ? taskTitle(record) : title);
  }

  function visible(store: TaskStore, id: number, cwd: string) {
    const record = store.list().find((listed) => listed.id === id);
    if (!record || (record.folder !== cwd && !isOwn(record))) {
      throw new Error(`No task ${id} in this folder or started by this conversation`);
    }
    return record;
  }

  function described({ record, state }: Task, shown: ShownTitle = { title: taskTitle(record) }) {
    const by = isOwn(record) ? " · started here" : "";
    const where = underHome(record.folder);
    return `${record.id} · ${said(state)} · ${where}${by} · ${titleShown(inWords(shown))}`;
  }

  return {
    start(task) {
      const next = starting.then(() => start(task));
      starting = next.catch(() => {});
      return next;
    },
    async list(at) {
      const cwd = projectFolder(at);
      const tasks = await listTasks(openTaskStore(home));
      const shown = tasks.filter(({ record }) => record.folder === cwd || isOwn(record));
      const titles = shownTitles(shown.map((task) => task.record));
      return shown.length === 0 ? "No tasks" : shown.map((task, place) => described(task, titles[place])).join("\n");
    },
    async read(id, at) {
      const store = openTaskStore(home);
      const task = await taskOf(store, visible(store, id, projectFolder(at)));
      const answer = await lastAnswer(store, task);
      return { title: `task ${id}`, text: `${described(task)}\n${answer ? endOf(answer) : "No answer yet"}` };
    },
    async stop(id) {
      const store = openTaskStore(home);
      const record = store.list().find((listed) => listed.id === id);
      if (!record) throw new Error(`No task ${id}`);
      if (!isOwn(record)) {
        throw new Error(
          `Task ${id} was not started by this conversation, so you cannot stop it. ` +
            `Only the user can, with ${COMMAND_NAME} tasks stop ${id}.`,
        );
      }
      const title = `task ${id}`;
      const { state } = await taskOf(store, record);
      if (!isUnderWay(state)) return { title, text: `Task ${id} had already ended: ${said(state)}` };
      await stopTask(store, record);
      const after = await taskOf(store, store.read(id) ?? record);
      return { title, text: `Task ${id}: ${said(after.state)}` };
    },
  };
}

const fromHome = (path: string) => path.replace(/^~(?=\/|$)/, homedir());

function existingFolder(path: string) {
  if (!statSync(path, { throwIfNoEntry: false })?.isDirectory()) throw new Error(`No such folder: ${path}`);
  return path;
}

const titleShown = (title: string) => cut(flatten(clean(title)), LONGEST_TITLE);

function said(state: TaskState) {
  return state.kind === "failed" ? `failed: ${flatten(clean(state.reason))}` : stateName(state);
}

async function lastAnswer(store: TaskStore, { record, state }: Task) {
  const exchange = lastExchangeOf(record.session);
  const partial = state.kind === "running" ? await partialOf(store.socketPath(record.socket)) : undefined;
  if (partial) return partial;
  const sinceLastPrompt = exchange.slice(exchange.findLastIndex(({ kind }) => kind === "sent") + 1);
  return sinceLastPrompt.findLast(({ kind }) => kind === "answer")?.text;
}

function endOf(answer: string) {
  if (answer.length <= LONGEST_ANSWER) return answer;
  return `[the start is cut]\n${answer.slice(-LONGEST_ANSWER)}`;
}
