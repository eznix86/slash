import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, rmdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { App } from "~/app.ts";
import { readTaskCommand, stopTaskCommand, tasksCommand } from "~/commands/tasks/tasks.ts";
import type { TaskSource } from "~/console/prompts/task-list.ts";
import { describePlace } from "~/sessions/place.ts";
import { serveMessages } from "~/support/socket-messages.ts";
import { PROTOCOL_VERSION, readRequest, type Request } from "~/tasks/protocol.ts";
import { openTaskStore, type OwnedTask } from "~/tasks/store.ts";
import { until } from "~test/support/background.ts";

let directory: string;
let session: string;
const servers: { close: () => Promise<void> }[] = [];
const owned: OwnedTask[] = [];

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "pi-read-"));
  const place = await describePlace("folder", process.cwd(), { directory } as App["home"]);
  session = join(place.sessions, "session");
  await mkdir(session);
});
afterEach(async () => {
  for (const task of owned.splice(0)) task[Symbol.dispose]();
  await Promise.all(servers.splice(0).map((server) => server.close()));
  await rm(directory, { recursive: true, force: true });
});

function fakeApp(extra: Record<string, unknown> = {}) {
  const shown: string[] = [];
  const terminal = {
    showSent: (text: string) => shown.push(`› ${text}`),
    answer: (text: string) => shown.push(text),
    note: (text: string) => shown.push(`note: ${text}`),
    endMessage() {},
    rest() {},
    idle() {},
    showQueued() {},
    showAllText() {},
    thinking() {},
    tool() {},
    ...extra,
  };
  return { app: { home: { directory }, terminal, clock: { now: () => 2 } } as unknown as App, shown };
}

function created(socket = "ab.sock") {
  const task = openTaskStore({ directory }).create({ session, folder: "/f", title: "t", startedAt: 1, socket });
  owned.push(task);
  return task;
}

function release(task: OwnedTask) {
  owned.splice(owned.indexOf(task), 1);
  task[Symbol.dispose]();
}

function host(handle: (request: Request) => unknown) {
  const socket = openTaskStore({ directory }).newSocketPath();
  servers.push(
    serveMessages({
      path: socket,
      version: PROTOCOL_VERSION,
      read: readRequest,
      handle: async (request) => handle(request),
    }),
  );
  return socket.slice(socket.lastIndexOf("/") + 1);
}

let entries = 0;

function record(kind: "user" | "assistant", text: string, stopReason?: string) {
  const content = kind === "user" ? text : [{ type: "text", text }];
  const value = { kind: `pi.${kind}`, model: [{ role: kind, content, stopReason }] };
  return `${JSON.stringify({ writes: [{ type: "entry", value: { ...value, id: ++entries, conversationId: 1 } }] })}\n`;
}

const history =
  record("user", "first") +
  record("assistant", "one", "stop") +
  record("user", "second") +
  record("assistant", "I look.", "toolUse") +
  record("user", "steer") +
  record("assistant", "lost attempt", "error");

test("reading an ended task shows the last exchange with what was steered, and the whole answer", async () => {
  await writeFile(join(session, "main.jsonl"), history + record("assistant", "done", "stop"));
  const task = created();
  task.end({ kind: "finished", at: 2 });
  release(task);
  const { app, shown } = fakeApp();
  await readTaskCommand(app, { id: task.id });
  expect(shown).toEqual(["› second", "I look.", "› steer", "done"]);
});

test("the running answer of a task stands under the question that it answers", async () => {
  await writeFile(join(session, "main.jsonl"), history);
  const socket = host((request) => (request.kind === "ping" ? { state: "running" } : { answer: "half" }));
  const task = created(socket);
  const { app, shown } = fakeApp();
  await readTaskCommand(app, { id: task.id });
  expect(shown).toEqual(["› second", "I look.", "› steer", "half", `note: Task ${task.id} is still running`]);
});

test("stopping a run that finished meanwhile does not say that it was stopped", async () => {
  let finish = () => {};
  const socket = host((request) => {
    if (request.kind !== "stop") return { state: "running" };
    finish();
    return {};
  });
  const task = created(socket);
  finish = () => {
    task.end({ kind: "finished", at: 2 });
    release(task);
  };
  const { app, shown } = fakeApp();
  await stopTaskCommand(app, { id: task.id });
  expect(shown).toEqual([`note: Task ${task.id} was not stopped: finished`]);
});

test("a task that cannot be removed yet says so in the list", async () => {
  const task = created();
  task.end({ kind: "finished", at: 2 });
  let source!: TaskSource;
  const { app } = fakeApp({
    opensScreens: true,
    async listTasks(given: TaskSource) {
      source = given;
      source.confirm({ kind: "task", id: task.id });
      return { kind: "closed" };
    },
  });
  await tasksCommand(app);
  expect(source.problem()).toBe(`Task ${task.id} is still ending`);
  expect(openTaskStore({ directory }).read(task.id)).toBeDefined();
});

test("the problem of a failed refresh goes when the list is read again", async () => {
  const task = created();
  task.end({ kind: "finished", at: 2 });
  const unreadable = join(directory, "_tasks", "99.json");
  let problem: string | undefined;
  const { app } = fakeApp({
    opensScreens: true,
    async listTasks(source: TaskSource, watch: (repaint: () => void) => void) {
      watch(() => {});
      await mkdir(unreadable);
      problem = await until(() => source.problem());
      await rmdir(unreadable);
      await until(() => (source.problem() === undefined ? true : undefined));
      return { kind: "closed" };
    },
  });
  await tasksCommand(app);
  expect(problem).toContain("EISDIR");
});
