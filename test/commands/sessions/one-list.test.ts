import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { hostname, tmpdir } from "node:os";
import { join } from "node:path";
import type { App } from "~/app.ts";
import { chooseFromList, destinationOf } from "~/commands/sessions/one-list.ts";
import type { TaskAnswer, TaskRow, TaskSource } from "~/console/prompts/task-list.ts";
import { describePlace, type Place } from "~/sessions/place.ts";
import { giveToTab } from "~/sessions/tab-sessions.ts";
import { tryLock } from "~/support/lock.ts";
import { openTaskStore, type OwnedTask } from "~/tasks/store.ts";
import { fauxSession } from "~test/support/faux-session.ts";

const FIRST = "2000-01-01T00-00-00-000Z";
const SECOND = "2000-01-02T00-00-00-000Z";

let home: string;
let place: Place;
const owned: OwnedTask[] = [];

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "one-list-"));
  place = await describePlace("folder", process.cwd(), { directory: home } as App["home"]);
  await mkdir(place.sessions, { recursive: true });
});
afterEach(async () => {
  for (const task of owned.splice(0)) task[Symbol.dispose]();
  await rm(home, { recursive: true, force: true });
});

function appThat(answer: (source: TaskSource) => TaskAnswer | Promise<TaskAnswer>) {
  const terminal = { note() {}, listTasks: async (source: TaskSource) => answer(source) };
  return { home: { directory: home }, terminal, clock: { now: () => 100 } } as unknown as App;
}

async function rowsSeen(see: (source: TaskSource) => void | Promise<void> = () => {}) {
  let rows: readonly TaskRow[] = [];
  const app = appThat(async (source) => {
    await see(source);
    rows = source.rows();
    return { kind: "closed" };
  });
  await chooseFromList(app, { place, startsAt: "current" });
  return rows;
}

function endedTask(session: string, at: number, folder = "/nowhere/someone") {
  const store = openTaskStore({ directory: home });
  const socket = `${crypto.randomUUID().slice(0, 8)}.sock`;
  const task = store.create({ session, folder, title: "sent away", startedAt: 1, socket });
  owned.push(task);
  task.end({ kind: "finished", at });
  return task;
}

const shown = (rows: readonly TaskRow[]) => rows.map(({ target, section }) => [target.kind, section]);

test("a session with an ended task is one row: the task, until something is said after it", async () => {
  await fauxSession(place.sessions, FIRST, "quiet", 10);
  await fauxSession(place.sessions, SECOND, "talked on", 30);
  endedTask(join(place.sessions, FIRST), 20);
  endedTask(join(place.sessions, SECOND), 20);

  const rows = await rowsSeen();
  expect(rows.map(({ target }) => target.kind).sort()).toEqual(["session", "task"]);
  expect(rows.find(({ target }) => target.kind === "session")!.title).toBe("talked on");
});

test("an ended task of another folder is listed until it was read", async () => {
  const elsewhere = join(home, "other-folder");
  await fauxSession(elsewhere, FIRST, "over there", 10);
  const task = endedTask(join(elsewhere, FIRST), 20);

  expect(shown(await rowsSeen())).toEqual([["task", "Other folders"]]);
  openTaskStore({ directory: home }).markSeen(task.id);
  expect(shown(await rowsSeen())).toEqual([]);
});

test("the marks of the rows are read once for each refresh", async () => {
  await fauxSession(place.sessions, FIRST, "held by another tab");
  const other = { name: "other", machine: hostname(), shell: { pid: process.pid, start: "" } };
  await giveToTab(place.sessions, other, FIRST);

  const rows = await rowsSeen(async (source) => {
    source.rows();
    await writeFile(join(place.sessions, "tabs.json"), "[]");
  });
  expect(rows[0]!.status).toContain("other tab");
});

test("a chosen session that ended at that moment is still chosen", async () => {
  await fauxSession(place.sessions, FIRST, "stays");
  const target = { kind: "session", id: SECOND, directory: place.sessions, isLive: true } as const;
  const app = appThat(() => ({ kind: "open", target }));

  const picked = await chooseFromList(app, { place, startsAt: "current" });
  expect(picked).toMatchObject({ kind: "session", target });
});

test("a session that a run without a host holds is left where it is", async () => {
  await fauxSession(place.sessions, FIRST, "held");
  using _run = tryLock(join(place.sessions, `${FIRST}.lock`));
  const target = { kind: "session", id: FIRST, directory: place.sessions, isLive: true } as const;

  const destination = await destinationOf(
    appThat(() => ({ kind: "closed" })),
    place,
    {
      kind: "session",
      target,
      title: "held",
    },
  );
  expect(destination.kind).toBe("held");
});
