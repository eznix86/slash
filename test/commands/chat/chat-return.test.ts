import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { App } from "~/app.ts";
import { openChat } from "~/commands/chat/chat.ts";
import type { Claim } from "~/commands/run/claim.ts";
import type { TaskAnswer, TaskSource } from "~/console/prompts/task-list.ts";
import { Interrupted } from "~/support/interrupt.ts";
import { openTaskStore } from "~/tasks/store.ts";

let directory: string;
const before = process.cwd();
beforeEach(async () => {
  directory = await realpath(await mkdtemp(join(tmpdir(), "pi-return-")));
});
afterEach(async () => {
  process.chdir(before);
  await rm(directory, { recursive: true, force: true });
});

test("a switch that fails does not make the session of the chat the current one", async () => {
  const sessions = join(directory, "sessions");
  await mkdir(join(sessions, "1"), { recursive: true });
  await mkdir(join(sessions, "2"));
  await writeFile(join(sessions, "current"), "1");
  const task = openTaskStore({ directory }).create({
    session: join(sessions, "1"),
    folder: directory,
    title: "t",
    startedAt: 1,
    socket: "ab.sock",
  });
  task.end({ kind: "finished", at: 2 });
  task[Symbol.dispose]();
  const failures: string[] = [];
  let pick!: (answer: TaskAnswer) => void;
  const keys = [
    async () => "/tasks",
    async (signal?: AbortSignal) => {
      pick({ kind: "open", target: { kind: "task", id: task.id } });
      signal!.throwIfAborted();
    },
  ];
  const terminal = new Proxy(
    {
      isInteractive: false,
      async askMessage(signal?: AbortSignal) {
        const next = keys.shift();
        if (next === undefined) throw new Interrupted();
        return next(signal);
      },
      pages: {
        list(_source: TaskSource, answered: (answer: TaskAnswer) => void) {
          pick = answered;
          return {};
        },
      },
      holdKeyboard: () => ({ [Symbol.dispose]() {} }),
      fail: (message: string) => failures.push(message),
    } as Record<string, unknown>,
    { get: (given, name: string) => given[name] ?? (() => {}) },
  );
  const app = { home: { directory }, terminal, clock: { now: () => 2 } } as unknown as App;
  const claim = {
    place: { kind: "folder", cwd: directory, sessions },
    session: { id: "2", path: join(sessions, "2"), becomesCurrent: false },
    prepare: async () => async () => ({
      kind: "local",
      conversation: {
        hasUnfinishedRun: false,
        subagents: async () => [],
        watch: async () => ({ value: { entries: [] }, stop: async () => {} }),
        status: async (after?: string) =>
          after
            ? new Promise(() => {})
            : { jobs: [], isRunning: false, isTelling: false, schedules: { isTicking: false, active: [] } },
        stopJobs: async () => [],
        startSchedules: async () => {},
        [Symbol.asyncDispose]: async () => {},
      },
    }),
    [Symbol.asyncDispose]: async () => {},
  } as unknown as Claim;

  const options = { place: "folder", session: { kind: "named", id: "2" } } as const;
  await openChat(app, { kind: "session", claim, options, shows: "nothing" });

  expect(failures).toEqual(["Task 1 has ended"]);
  expect(await readFile(join(sessions, "current"), "utf8")).toBe("1");
});
