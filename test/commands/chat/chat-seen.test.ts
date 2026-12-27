import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { App } from "~/app.ts";
import { openChat } from "~/commands/chat/chat.ts";
import { systemClock } from "~/support/clock.ts";
import type { Claim } from "~/commands/run/claim.ts";
import type { Shows } from "~/commands/chat/stay.ts";
import { Interrupted } from "~/support/interrupt.ts";
import { openTaskStore } from "~/tasks/store.ts";

let directory: string;
let sessions: string;
const before = process.cwd();
beforeEach(async () => {
  directory = await realpath(await mkdtemp(join(tmpdir(), "pi-seen-")));
  sessions = join(directory, "sessions");
  await mkdir(join(sessions, "1"), { recursive: true });
});
afterEach(async () => {
  process.chdir(before);
  await rm(directory, { recursive: true, force: true });
});

const asked = { id: 1, kind: "pi.user", conversationId: 1, model: [{ role: "user", content: "hello" }] };
const notice = { id: 2, kind: "slash.note", conversationId: 1, data: { lines: ["● the build ended"] } };

const record = (...entries: object[]) =>
  writeFile(
    join(sessions, "1", "main.jsonl"),
    entries.map((value) => `${JSON.stringify({ writes: [{ type: "entry", value }] })}\n`).join(""),
  );

type Chat = { shows: Shows; messages: string[]; entries: () => object[]; more?: Record<string, unknown> };

async function chat({ shows, messages, entries, more = {} }: Chat) {
  const notices: string[] = [];
  const failures: string[] = [];
  const terminal = new Proxy(
    {
      async askMessage(signal: AbortSignal) {
        await Bun.sleep(20);
        if (signal.aborted) throw signal.reason;
        const next = messages.shift();
        if (next === undefined) throw new Interrupted();
        return next;
      },
      isInteractive: false,
      holdKeyboard: () => ({ [Symbol.dispose]() {} }),
      showNotice: (lines: string[]) => notices.push(...lines),
      fail: (message: string) => failures.push(message),
      wholePage: () => ({ surface: new Proxy({}, { get: () => () => {} }), wrappedRows: () => [] }),
      recorded: () => new Proxy({}, { get: () => () => {} }),
      ...more,
    } as Record<string, unknown>,
    { get: (given, name: string) => given[name] ?? (() => {}) },
  );
  const app = { home: { directory }, terminal, clock: systemClock } as unknown as App;
  const view = () => ({ entries: entries(), docs: {} });
  const quiet = { jobs: [], isRunning: false, isTelling: false, schedules: { isTicking: false, active: [] } };
  const claim = {
    place: { kind: "folder", cwd: directory, sessions },
    session: { id: "1", path: join(sessions, "1"), becomesCurrent: false },
    open: async () => ({
      kind: "local",
      conversation: {
        hasUnfinishedRun: false,
        watch: async () => ({
          value: view(),
          clock: { startedAt: 0, tokensBefore: { input: 0, output: 0 } },
          start() {},
          stop: async () => {},
        }),
        status: async (after?: string) => {
          const now = { ...quiet, noted: (entries().at(-1) as { id: number }).id };
          return after === JSON.stringify(now) ? new Promise(() => {}) : now;
        },
        questions: async () => new Promise(() => {}),
        subagents: async () => [],
        stopJobs: async () => [],
        startSchedules: async () => {},
        compactionSize: async () => ({}),
        idleDue: async () => undefined,
        [Symbol.asyncDispose]: async () => {},
      },
    }),
    [Symbol.asyncDispose]: async () => {},
  } as unknown as Claim;
  const options = { place: "folder", session: { kind: "named", id: "1" } } as const;
  await openChat(app, { kind: "session", claim, options, shows });
  return { notices, failures };
}

test("a notice that comes while the conversation is printed is shown after it", async () => {
  await record(asked);
  const { notices } = await chat({ shows: "conversation", messages: [""], entries: () => [asked, notice] });
  expect(notices).toEqual(["● the build ended"]);
});

test("a notice that comes while a switch fails is shown when the chat returns", async () => {
  await record(asked);
  const task = openTaskStore({ directory }).create({
    session: join(sessions, "1"),
    folder: directory,
    title: "t",
    startedAt: 1,
    socket: "ab.sock",
  });
  const entries: object[] = [asked];
  let openBar = () => {};
  let choose = () => {};
  const bar = {
    showWork(source: { open: () => void }) {
      openBar = source.open;
      return { [Symbol.dispose]() {} };
    },
    pages: {
      list(_source: unknown, answered: (answer: object) => void) {
        choose = () => answered({ kind: "open", target: { kind: "task", id: task.id } });
        return {};
      },
    },
    look: () => choose(),
    async askMessage(signal: AbortSignal) {
      if (entries.length === 1) {
        entries.push(notice);
        openBar();
        signal.throwIfAborted();
      }
      await Bun.sleep(20);
      if (signal.aborted) throw signal.reason;
      throw new Interrupted();
    },
  };
  const { notices, failures } = await chat({ shows: "nothing", messages: [], entries: () => entries, more: bar });
  task[Symbol.dispose]();
  expect(failures).toEqual([`Task ${task.id} does not respond. Stop it with / tasks stop ${task.id}.`]);
  expect(notices).toEqual(["● the build ended"]);
});
