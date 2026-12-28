import { afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, readdirSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { makeCopyDirectory } from "~/jobs/copies.ts";
import { openTaskStore } from "~/tasks/store.ts";
import { git } from "~test/jobs/project.ts";
import { alertsIn } from "~test/support/alerts.ts";
import { isAlive, until } from "~test/support/background.ts";
import { copiesOf, writeInEveryFolder } from "~test/support/copies.ts";
import { createProject, finished } from "~test/support/project.ts";
import { startInTerminal } from "~test/support/terminal.ts";

setDefaultTimeout(30_000);
const jobCli = join(import.meta.dir, "..", "support", "job-cli.ts");

let project: Awaited<ReturnType<typeof createProject>>;
beforeEach(async () => {
  project = await createProject({ command: [process.execPath, jobCli] });
});
afterEach(() => project.remove());

const file = (name: string) => join(project.folder, name);
const read = (name: string) => Bun.file(file(name)).text();
const alerts = () => join(project.root, "alerts");
const store = () => openTaskStore({ directory: project.home });
const ended = (id = 1) => until(() => store().read(id)?.end);
const hostPids = () => Bun.file(join(project.home, "host-pids")).text();
const hostsOver = () =>
  until(async () => ((await hostPids()).trim().split("\n").map(Number).some(isAlive) ? undefined : true));
const copies = () => readdirSync(join(project.home, "_copies")).filter((name) => /^[0-9a-f]{8}$/.test(name));

function start(env: Record<string, string> = {}, args = ["-b", "change it"], cwd = project.folder) {
  const all = { ...project.env("jobs"), ALERT_FILE: alerts(), ...env };
  return finished(Bun.spawn([...project.command, ...args], { cwd, env: all, stdout: "pipe", stderr: "pipe" }));
}

async function ran(env: Record<string, string> = {}) {
  const started = await start(env);
  await ended();
  await hostsOver();
  return started;
}

const readTask = async (id = 1) => (await start({}, ["tasks", "read", String(id)])).stderr;

async function repository() {
  await writeFile(file("a.txt"), "a\n");
  git(project.folder, "init", "--quiet");
  git(project.folder, "add", "--all");
  git(project.folder, "commit", "--quiet", "-m", "start");
}

test("a job works in a copy, delivers its changes and says what changed", async () => {
  await repository();
  const started = await ran({ JOB_RUNS: "pwd > where.txt; echo b >> a.txt" });
  expect(started.stderr).toStartWith("Task 1 works in its own copy of the project: change it · / tasks to look\n");
  expect(await read("a.txt")).toBe("a\nb\n");
  expect(await read("where.txt")).toMatch(/\/_copies\/[0-9a-f]{8}\/project\n$/);
  expect(await readTask()).toContain(`changed  a.txt +1 · where.txt +1 · in ${project.folder}\n`);
  expect(copies()).toEqual([]);
});

test("the session, the task and the undo of a job belong to the folder it was started in", async () => {
  await repository();
  await ran({ JOB_RUNS: "echo b >> a.txt" });
  expect(store().read(1)).toMatchObject({ folder: project.folder });
  expect(await project.sessions()).toHaveLength(1);
  const undone = await start({}, ["undo", "--yes"]);
  expect(undone.stdout).toContain("Put 1 file back");
  expect(await read("a.txt")).toBe("a\n");
});

test("the job hears that nobody watches and where its copy is from", async () => {
  await repository();
  await ran();
  const { system } = JSON.parse((await read("heard")).split("\n")[0]!);
  expect(system).toContain("This is an autonomous job");
  expect(system).toContain(`You work in a copy of ${project.folder}`);
});

test("a run that is not a job hears nothing about one", async () => {
  await start({}, ["hello"]);
  expect(await read("heard")).not.toContain("autonomous job");
});

test("the notification of an ended job is the first line of its report", async () => {
  await repository();
  await writeFile(join(project.home, "settings.json"), JSON.stringify({ notifications: true }));
  await ran();
  await until(() => alertsIn(alerts()).length === 1 || undefined);
  expect(alertsIn(alerts())).toEqual([{ title: "change it", line: "Finished · The work is done." }]);
});

test("in the home folder a job works in the folder itself", async () => {
  const started = await start({ HOME: project.folder, JOB_RUNS: "echo here > made.txt" });
  await ended();
  expect(started.stderr).toStartWith("Task 1 works in this folder: change it · / tasks to look\n");
  expect(await read("made.txt")).toBe("here\n");
  expect(existsSync(join(project.home, "_copies"))).toBe(false);
});

test("a copy that fails leaves the job working in the folder, and says why", async () => {
  await repository();
  git(project.folder, "config", "core.worktree", project.folder);
  await ran({ JOB_RUNS: "echo b >> a.txt" });
  expect(await read("a.txt")).toBe("a\nb\n");
  expect(await readTask()).toContain("No copy was made, so the task works in this folder: its git settings");
  expect(copies()).toEqual([]);
});

test("a stopped job delivers nothing and says where its changes are", async () => {
  await repository();
  await start({ JOB_RUNS: "echo b >> a.txt", JOB_HOLDS: "1" });
  await until(() => copiesOf(project).find((copy) => Bun.file(join(copy, "a.txt")).size > 2));
  await start({}, ["tasks", "stop", "1"]);
  expect(await read("a.txt")).toBe("a\n");
  expect(await readTask()).toContain(`changes are in ${copiesOf(project)[0]}\n`);
});

test("a failed job delivers nothing and keeps its changes", async () => {
  await repository();
  await ran({ JOB_RUNS: "echo b >> a.txt", JOB_FAILS: "1" });
  expect(await read("a.txt")).toBe("a\n");
  expect(await readTask()).toContain("changes are in ");
});

test("a stopped job with nothing changed leaves no copy", async () => {
  await repository();
  await start({ JOB_HOLDS: "1" });
  await until(() => Bun.file(file("heard")).size > 0 || undefined);
  await start({}, ["tasks", "stop", "1"]);
  expect(copies()).toEqual([]);
  expect(await readTask()).not.toContain("changes are in");
});

async function conflicting(solves: string) {
  await repository();
  await start({ JOB_RUNS: "echo job > a.txt", JOB_SOLVES: solves, JOB_HOLDS: "1" });
  await until(() => copiesOf(project).find((copy) => Bun.file(join(copy, "a.txt")).size === 4));
  await writeFile(file("a.txt"), "mine\n");
  await writeFile(file("go"), "");
  await ended();
  await hostsOver();
}

test("a job solves a conflict that it is told about, and delivers again", async () => {
  await conflicting("echo mine and job > a.txt");
  expect(await read("a.txt")).toBe("mine and job\n");
  expect(await readTask()).toContain("changed  a.txt +1 -1");
  expect(copies()).toEqual([]);
});

test("a conflict that the job does not solve is told once and leaves the user's file", async () => {
  await conflicting("true");
  expect(await read("a.txt")).toBe("mine\n");
  expect((await read("heard")).match(/"last":"\[A message from the program/g)).toHaveLength(2);
  expect(await readTask()).toContain(
    `conflict  a.txt, your version stays · the job's version is in ${copiesOf(project)[0]}\n`,
  );
});

test("delivery waits for a background command of the job to end", async () => {
  await repository();
  const command = "while [ ! -f go ] && [ $SECONDS -lt 40 ]; do sleep 0.05; done";
  await start({ JOB_RUNS: "echo b >> a.txt", JOB_BACKGROUND: `${command}; echo c >> a.txt` });
  await until(
    async () => ((await Bun.file(file("heard")).exists()) && (await read("heard")).split("\n").length > 2) || undefined,
  );
  expect(await read("a.txt")).toBe("a\n");
  await writeInEveryFolder(project, "go");
  await ended();
  expect(await read("a.txt")).toBe("a\nb\nc\n");
});

test("an ended job's session goes on in the folder it was started in", async () => {
  await repository();
  await ran();
  const [session] = await project.sessions();
  const next = await start({ JOB_RUNS: "pwd > where.txt" }, ["--session", session!, "again"]);
  expect(next.exitCode).toBe(0);
  expect(await read("where.txt")).toBe(`${project.folder}\n`);
});

test("an opened job shows what it delivered, and delivers its follow-ups", async () => {
  await repository();
  await start({ JOB_RUNS: "echo b >> a.txt", JOB_HOLDS: "1" });
  const screen = startInTerminal(project, ["tasks"], { JOB_RUNS: "" });
  await screen.shows("↑↓ select");
  screen.type("\r");
  await screen.shows("Thinking");
  await writeInEveryFolder(project, "go");
  await screen.shows("changed  a.txt +1");
  await screen.shows("Ask anything");
  screen.type("more\r");
  await screen.shows("changed  a.txt +2");
  screen.type("\x1b");
  await ended();
  expect(await read("a.txt")).toBe("a\nb\nb\n");
});

test("an interrupted task with an earlier delivery says what arrived and where the copy is", async () => {
  const delivery = { folder: project.folder, changed: [{ path: "a.txt" }], conflicts: [], left: [] };
  const tasks = store();
  makeCopyDirectory(project.home, "aaaaaaaa");
  const session = join(project.home, "session");
  await mkdir(session);
  const task = tasks.create({
    session,
    folder: project.folder,
    title: "t",
    startedAt: 0,
    socket: "a.sock",
    copy: "aaaaaaaa",
  });
  task.deliver(delivery);
  task[Symbol.dispose]();
  const said = await readTask();
  expect(said).toContain("changed  a.txt");
  expect(said).toContain("the copy is in ");
});
