import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { App } from "~/app.ts";
import { agentTasks } from "~/commands/tasks/agent-tasks.ts";
import { announceEnded } from "~/commands/tasks/ended-tasks.ts";
import { taskRows } from "~/commands/tasks/task-rows.ts";
import { taskListPrompt } from "~/console/prompts/task-list.ts";
import { createPalette } from "~/console/rendering/palette.ts";
import type { Terminal } from "~/console/terminal.ts";
import { sessionNameFile } from "~/sessions/session-name.ts";
import { openTaskStore } from "~/tasks/store.ts";

let directory: string;

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "pi-names-"));
  await mkdir(join(directory, "session"));
});
afterEach(() => rm(directory, { recursive: true, force: true }));

const session = () => join(directory, "session");
const name = (text: string) => sessionNameFile(session()).save(text);

function ended(title: string) {
  using task = openTaskStore({ directory }).create({
    session: session(),
    folder: "/work",
    title,
    startedAt: 0,
    socket: "a.sock",
  });
  task.end({ kind: "finished", at: 0 });
  return { record: openTaskStore({ directory }).read(task.id)!, state: { kind: "finished" as const, at: 0 } };
}

function listOf(tasks: Parameters<typeof taskRows>[0], columns: number) {
  const source = { title: "", empty: "", rows: () => taskRows(tasks, 0), problem: () => undefined, confirm: () => {} };
  const list = taskListPrompt(source, createPalette({ NO_COLOR: "1" }), () => 40);
  return () => list.lines(columns).map((line) => Bun.stripANSI(line));
}

test("a name that comes after the start shows in the open list, and without one the message does", async () => {
  const lines = listOf([ended("yep do it")], 80);
  expect(lines()[0]).toContain("yep do it");
  await name("Compare the login options");
  expect(lines()[0]).toContain("Compare the login options");
  expect(lines()[0]).not.toContain("yep do it");
});

test("two tasks of one session are told apart by their messages, also in 30 columns", async () => {
  const tasks = [ended("yep the login page is failing again"), ended("and the public one")];
  await name("Compare the login options");
  const wide = listOf(tasks, 100)();
  expect(wide[0]).toContain("Compare the login options · yep the login page is");
  expect(wide[1]).toContain("Compare the login options · and the public one");
  const narrow = listOf(tasks, 30)();
  expect(narrow[0]).toContain("· yep the log");
  expect(narrow[1]).toContain("· and the pu");
  for (const line of narrow) expect(Bun.stringWidth(line)).toBeLessThanOrEqual(30);
});

test("two messages that begin alike stay apart after a short name", async () => {
  const tasks = [ended("continue with the header"), ended("continue with the footer")];
  await name("web auth");
  const [first, second] = listOf(tasks, 80)();
  expect(first).toContain("web auth · continue with the header");
  expect(second).toContain("web auth · continue with the footer");
});

test("at 80 columns the question of a second press is whole beside two long names", async () => {
  const tasks = [ended("yep the login page is failing again"), ended("and the public one")];
  await name("Compare the login options");
  const source = { title: "", empty: "", rows: () => taskRows(tasks, 0), problem: () => undefined, confirm: () => {} };
  const list = taskListPrompt(source, createPalette({ NO_COLOR: "1" }), () => 40);
  list.press({ name: "text", text: "x" });
  expect(Bun.stripANSI(list.lines(80)[0]!)).toContain("press x again to remove");
});

test("a task whose session folder is gone is listed by its message", async () => {
  const task = ended("yep do it");
  await name("Compare the login options");
  await rm(session(), { recursive: true });
  expect(listOf([task], 80)()[0]).toContain("yep do it");
});

test("the line about an ended task and the list of the agent use the name", async () => {
  ended("yep do it");
  await name("Compare the login options");
  const notes: string[] = [];
  announceEnded({ directory } as App["home"], { note: (text: string) => notes.push(text) } as unknown as Terminal);
  expect(notes).toEqual(["Task 1 finished: Compare the login options · / tasks"]);
  const controls = agentTasks({ home: { directory } } as App, { session: "other", place: "folder" });
  expect(await controls.list("/work")).toBe("1 · finished · /work · Compare the login options");
});
