import { afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { folderName } from "~/sessions/folder.ts";
import { tryLock, tryShare } from "~/support/lock.ts";
import { createProject, finished, readUntil } from "~test/support/project.ts";
import { startInTerminal } from "~test/support/terminal.ts";

setDefaultTimeout(30_000);
const ASKS = "Ask anything";
let project: Awaited<ReturnType<typeof createProject>>;
let children: Bun.Subprocess[];
beforeEach(async () => {
  project = await createProject();
  children = [];
});
afterEach(async () => {
  for (const child of children) child.kill("SIGKILL");
  await Promise.all(children.map((child) => child.exited));
  await project.remove();
});

const directory = () => join(project.home, folderName(project.folder));
const go = () => writeFile(join(project.folder, "go"), "");

function start(script: string, args: string[]) {
  const child = project.start(script, args);
  children.push(child);
  return child;
}

function chat() {
  const run = startInTerminal(project, ["-i"], { FAUX_SCRIPT: "chat" });
  children.push(run.child);
  return run;
}

async function working(args: string[]) {
  const child = start("hang", args);
  await readUntil(child.stderr, "model called");
  return child;
}

async function listed() {
  const { stdout } = await project.run("report", ["sessions"]);
  return stdout
    .split("\n")
    .filter(Boolean)
    .map((line) => line.split("\t"));
}

async function idOf(title: string) {
  return (await listed()).find((row) => row[1] === title)![0]!;
}

test("two runs on two sessions of one folder work at once, and neither loses a todo", async () => {
  const one = start("planning", ["first plan"]);
  await readUntil(one.stderr, "tool bash");
  const two = start("planning", ["new", "second plan"]);
  await readUntil(two.stderr, "tool bash");
  const { items } = await project.read(join(folderName(project.folder), "todos.json"));
  expect(items.map((item: { text: string }) => item.text)).toEqual([
    "read the config",
    "write the test",
    "read the config",
    "write the test",
  ]);
  await go();
  expect([await one.exited, await two.exited]).toEqual([0, 0]);
  expect(await project.sessions()).toHaveLength(2);
});

test("a run stores the session it starts or continues, and none stored starts a new one", async () => {
  const stored = () => Bun.file(join(directory(), "current")).text();
  await project.run("report", ["older"]);
  expect(await stored()).toBe(await idOf("older"));
  await project.run("report", ["new", "newer"]);
  expect(await stored()).toBe(await idOf("newer"));
  await project.run("report", ["--session", await idOf("older"), "once"]);
  expect(await stored()).toBe(await idOf("newer"));
  await writeFile(join(directory(), "current"), "none");
  expect((await listed()).map((row) => row[4])).toEqual([undefined, undefined]);
  expect((await project.run("report", ["fresh"])).stdout).toBe("small has seen 1: fresh\n");
  expect(await stored()).toBe(await idOf("fresh"));
});

test("a second run on a busy session is refused with its title and both ways out", async () => {
  await project.run("report", ["fix the login"]);
  await working(["more"]);
  const second = await project.run("report", ["me too"]);
  expect(second).toMatchObject({
    exitCode: 1,
    stdout: "",
    stderr:
      `/: Another run is already working in ${project.folder}, on "fix the login". ` +
      "Use / new <prompt> for a new session, or / sessions to choose another.\n",
  });
  expect(await project.sessions()).toHaveLength(1);
  expect((await project.run("report", ["new", "aside"])).exitCode).toBe(0);
});

test("a busy global session names the global ways out", async () => {
  await working(["g", "wait"]);
  const second = await project.run("report", ["g", "me too"]);
  expect(second.stderr).toContain("in the global conversation");
  expect(second.stderr).toContain("Use / g new <prompt> for a new session, or / g sessions to choose another.");
});

test("new runs share run.lock, and a previous version that wants it alone finds the folder busy", async () => {
  await working(["one"]);
  await working(["new", "two"]);
  const path = join(directory(), "run.lock");
  expect(tryLock(path)).toBeUndefined();
  using shared = tryShare(path);
  expect(shared).toBeDefined();
});

test("while a previous version holds run.lock, no new run starts and nothing is deleted", async () => {
  await project.run("report", ["kept"]);
  const id = await idOf("kept");
  using old = tryLock(join(directory(), "run.lock"));
  expect(old).toBeDefined();
  for (const args of [["more"], ["new", "more"]]) {
    expect(await project.run("report", args)).toMatchObject({
      exitCode: 1,
      stderr: `/: Another run is already working in ${project.folder}. Try again when it has ended.\n`,
    });
  }
  expect(await project.run("report", ["sessions", "delete", id])).toMatchObject({
    exitCode: 1,
    stderr: "/: Another run is working here\n",
  });
  expect(await project.sessions()).toEqual([id]);
});

test("another session is deleted while a run works, and the busy one is not", async () => {
  await project.run("report", ["idle"]);
  await project.run("report", ["new", "busy"]);
  const [idle, busy] = [await idOf("idle"), await idOf("busy")];
  await working(["more"]);
  expect(await project.run("report", ["sessions", "delete", busy])).toMatchObject({
    exitCode: 1,
    stderr: "/: Another run is working here\n",
  });
  expect(await project.run("report", ["sessions", "delete", idle])).toMatchObject({
    exitCode: 0,
    stderr: "Deleted: idle\n",
  });
  expect(await project.sessions()).toEqual([busy]);
  expect((await finished(start("report", ["--session", idle, "go"]))).stderr).toContain("Unknown session");
});

test("a chat that cannot switch to a busy session stays in its own, which stays current", async () => {
  await project.run("report", ["older"]);
  await project.run("report", ["new", "newer"]);
  const older = await idOf("older");
  const run = chat();
  await run.shows(ASKS);
  await working(["--session", older, "wait"]);
  run.type("/s\r");
  await run.shows("esc close");
  run.type("\x1b[B\r");
  await run.shows("Still working in the other tab");
  await run.shows(ASKS, 2);
  run.type("still here\r");
  await run.shows("small has seen 2: still here");
  expect((await listed()).find((row) => row[4] === "current")![1]).toBe("newer");
  expect((await project.run("report", ["me too"])).stderr).toContain('on "newer"');
  run.type("\r");
  expect(await run.child.exited).toBe(0);
});

test("/new and /sessions release the session that the chat leaves", async () => {
  await project.run("report", ["first"]);
  const first = await idOf("first");
  const run = chat();
  await run.shows(ASKS);
  run.type("/new\r");
  await run.shows(ASKS, 2);
  expect((await project.run("report", ["--session", first, "free"])).exitCode).toBe(0);
  run.type("second\r");
  await run.shows("small has seen 1: second");
  await run.shows(ASKS, 3);
  const second = await idOf("second");
  expect((await project.run("report", ["--session", second, "no"])).stderr).toContain('on "second"');
  run.type("/s\r");
  await run.shows("esc close");
  run.type("\x1b[B\r");
  await run.shows(ASKS, 4);
  expect((await project.run("report", ["--session", second, "free now"])).exitCode).toBe(0);
  expect((await project.run("report", ["--session", first, "no"])).stderr).toContain("Another run");
  run.type("\r");
  expect(await run.child.exited).toBe(0);
});
