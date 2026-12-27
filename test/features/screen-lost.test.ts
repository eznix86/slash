import { expect, setDefaultTimeout, test } from "bun:test";
import { join } from "node:path";
import { alertsIn } from "~test/support/alerts.ts";
import { isAlive, until } from "~test/support/background.ts";
import { commandPid, start } from "~test/support/hosted.ts";
import {
  ended,
  hostPids,
  hostsOver,
  openFirst,
  type Project,
  release,
  type Run,
  shown,
  store,
  useProjects,
} from "~test/support/open-task.ts";

setDefaultTimeout(20_000);
const newProject = useProjects();

const alertFile = (project: Project) => ({ ALERT_FILE: join(project.root, "alerts") });
const notified = (project: Project) => alertsIn(join(project.root, "alerts")).map(({ title }) => title);
const tasks = async (project: Project) => (await project.run("report", ["tasks"])).stdout;

async function lose(run: Run, how: "closed" | "SIGHUP" | "SIGKILL") {
  if (how === "closed") run.child.terminal!.close();
  else run.child.kill(how);
  await run.child.exited;
}

test.each(["closed", "SIGHUP", "SIGKILL"] as const)(
  "a run whose screen is %s goes on as a task, and its answer can be read",
  async (how) => {
    const project = await newProject();
    const run = start(project, "survivor", ["go"], alertFile(project));
    const command = await commandPid(project);
    await lose(run, how);
    await until(() => store(project).read(1));
    expect(isAlive(command)).toBe(true);
    expect(await tasks(project)).toStartWith("1\trunning\t");
    await release(project);
    expect(await ended(project)).toMatchObject({ kind: "finished" });
    expect((await project.run("report", ["tasks", "read", "1"])).stdout).toContain("went");
    await until(() => notified(project).length === 1 || undefined);
    expect(notified(project)).toEqual(["/ task 1 finished"]);
    await hostsOver(project);
  },
);

test("a run that went on by itself leaves the next prompt a new session", async () => {
  const project = await newProject();
  const run = start(project, "survivor");
  await commandPid(project);
  await lose(run, "closed");
  await until(() => store(project).read(1));
  expect((await project.run("report", ["next"])).stdout).toBe("small has seen 1: next\n");
  await release(project);
  await ended(project);
});

test("a task that went on by itself is stopped by tasks stop, and its command ends", async () => {
  const project = await newProject();
  const run = start(project, "survivor");
  const command = await commandPid(project);
  await lose(run, "closed");
  await until(() => store(project).read(1));
  expect((await project.run("report", ["tasks", "stop", "1"])).stderr).toBe("Task 1 stopped\n");
  expect(await ended(project)).toMatchObject({ kind: "stopped" });
  await until(() => !isAlive(command) || undefined);
});

test("SIGTERM to the host of a task that went on by itself stops the task and its command", async () => {
  const project = await newProject();
  const run = start(project, "survivor");
  const command = await commandPid(project);
  await lose(run, "closed");
  await until(() => store(project).read(1));
  process.kill(hostPids(project)[0]!, "SIGTERM");
  expect(await ended(project)).toMatchObject({ kind: "stopped" });
  await until(() => !isAlive(command) || undefined);
});

test("a question that is open when the terminal closes waits in the task, and the user is told", async () => {
  const project = await newProject();
  await release(project);
  const run = start(project, "asking", ["go"], alertFile(project));
  await run.shows("Which database?");
  expect(notified(project)).toEqual([]);
  await lose(run, "closed");
  await until(() => notified(project).length === 1 || undefined);
  expect(notified(project)).toEqual(["/ task 1 waits for you"]);
  expect(await tasks(project)).toStartWith("1\twaiting for you\t");
  const opened = await openFirst(project);
  await shown(opened, "Which database?");
});

test("SIGTERM ends a run with an open question, and no task is left", async () => {
  const project = await newProject();
  await release(project);
  const run = start(project, "asking");
  await run.shows("Which database?");
  run.child.kill("SIGTERM");
  await run.child.exited;
  await hostsOver(project);
  expect(await tasks(project)).toBe("No tasks\n");
});

test("a chat that waits at its prompt ends when its terminal closes", async () => {
  const project = await newProject();
  const run = start(project, "report", ["-i", "go"]);
  await run.shows("Ask anything");
  await lose(run, "closed");
  await hostsOver(project);
  expect(await tasks(project)).toBe("No tasks\n");
});
