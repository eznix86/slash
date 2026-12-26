import { afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import { join } from "node:path";
import { folderName } from "~/sessions/folder.ts";
import { createProject } from "~test/support/project.ts";
import { startInTerminal } from "~test/support/terminal.ts";

setDefaultTimeout(20_000);
let project: Awaited<ReturnType<typeof createProject>>;
beforeEach(async () => {
  project = await createProject();
});
afterEach(() => project.remove());

const listFile = () => join(folderName(project.folder), "todos.json");

test("the agent adds and updates todos, and reads back the list in few words", async () => {
  const { stdout, stderr } = await project.run("plan", ["do the work"]);
  expect(stdout).toContain("todos 1 of 3 done\n1 done read the config\n2 doing write the test\n3 open fix the parser");
  expect(stderr).toContain("\ntodos 0 of 3 done\ntodos 1 of 3 done\n");
  expect(stderr).not.toContain("tool todos");
  expect((await project.read(listFile())).items[0]).toMatchObject({ id: 1, state: "done", by: "agent" });
});

test("open items reach the next run as a note, and the system prompt does not change", async () => {
  const heard = async (prompt: string) => JSON.parse((await project.run("heard", [prompt])).stdout);
  await project.run("report", ["todos", "add", "fix the parser"]);
  const first = await heard("one");
  expect(first.users[0]).toContain("1 open fix the parser (user)");
  expect(JSON.stringify(first.users[1])).toContain("one");
  expect(first.namesAnItem).toBe(false);

  const second = await heard("two");
  expect(second.users.slice(0, 2)).toEqual(first.users);
  expect(second.users).toHaveLength(3);
  expect(second.system).toBe(first.system);

  await project.run("report", ["todos", "done", "1"]);
  const third = await heard("three");
  expect(third.users.at(-2)).toContain("no items are open now");
  expect(third.system).toBe(first.system);
  expect((await project.run("report", ["sessions"])).stdout).toContain("\tone\t");
});

test("without open items a run gets no note", async () => {
  expect((await project.run("heard", ["one"])).stdout).not.toContain("Saved todo list:");
});

test("a damaged list warns, the run goes on and the tool answers with the error", async () => {
  await project.run("report", ["todos", "add", "x"]);
  const path = join(project.home, listFile());
  await Bun.write(path, "{ broken");
  const { stdout, stderr, exitCode } = await project.run("listing", ["what is open"]);
  expect(exitCode).toBe(0);
  expect(stderr).toContain("todos.json is damaged.");
  expect(stderr).toContain("todos failed:");
  expect(stdout).toContain("is damaged");
  expect(await Bun.file(path).text()).toBe("{ broken");
});

test("a run shows one list for its todos calls, updated in place", async () => {
  const run = startInTerminal(project, ["do the work"], { FAUX_SCRIPT: "plan" });
  expect(await run.child.exited).toBe(0);
  const screen = run.display();
  expect(screen).toContain("● Todos · 1 of 3 done\n├ ✓ read the config\n├ › write the test\n└ · fix the parser");
  expect(screen.match(/● Todos/g)).toHaveLength(1);
  expect(screen).not.toContain("Running todos");
});

test("todos calls with other work between them show the list again", async () => {
  const run = startInTerminal(project, ["do the work"], { FAUX_SCRIPT: "planning" });
  await run.shows("● Todos · 0 of 2 done");
  await run.shows("Running");
  await Bun.write(join(project.folder, "go"), "");
  expect(await run.child.exited).toBe(0);
  expect(run.display()).toContain("● Todos · 1 of 2 done\n├ ✓ read the config\n└ · write the test");
});

test("a todos call beside a running command waits for it", async () => {
  const run = startInTerminal(project, ["do the work"], { FAUX_SCRIPT: "mixed" });
  expect(await run.child.exited).toBe(0);
  const screen = run.display();
  expect(screen).toContain("● Ran sleep 0.3; echo beside ✓\n\n● Todos · 0 of 1 done\n└ · read it");
  expect(screen).not.toContain("Running sleep");
});
