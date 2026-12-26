import { expect, setDefaultTimeout, test } from "bun:test";
import { join } from "node:path";
import { folderName } from "~/sessions/folder.ts";
import { lastExchangeOf } from "~/sessions/session-summary.ts";
import { isAlive, until } from "~test/support/background.ts";
import { allEnd, commandPid, CTRL_C, start } from "~test/support/hosted.ts";
import { hostPids, release, useProjects } from "~test/support/open-task.ts";
import { leave, project as shellProject, shell, CLI, useShellProject } from "~test/support/shell-run.ts";

setDefaultTimeout(20_000);
useShellProject();
const newProject = useProjects();

async function working() {
  const project = await newProject();
  const run = start(project, "survivor");
  const command = await commandPid(project);
  expect(hostPids(project)).toHaveLength(1);
  return { project, run, command };
}

test("Ctrl+C stops the run and its command, and exits 130", async () => {
  const { project, run, command } = await working();
  run.type(CTRL_C);
  expect(await run.child.exited).toBe(130);
  expect(run.screen()).toContain("✗ Interrupted");
  await allEnd(command, ...hostPids(project));
  expect((await project.run("report", ["again"])).stderr).not.toContain("Resuming");
});

test.each(["SIGKILL", "SIGTERM", "SIGHUP", "SIGQUIT"] as const)(
  "a client that gets %s takes the run and its command with it, to be resumed",
  async (signal) => {
    const { project, run, command } = await working();
    run.child.kill(signal);
    await run.child.exited;
    await allEnd(command, ...hostPids(project));
    await release(project);
    expect((await project.run("report", ["again"])).stderr).toContain("Resuming the unfinished run");
    expect((await project.run("report", ["tasks"])).stdout).toBe("No tasks\n");
  },
);

test("closing the terminal ends the run and its command", async () => {
  const { project, run, command } = await working();
  run.child.terminal!.close();
  await run.child.exited;
  await allEnd(command, ...hostPids(project));
});

test("a host that dies under a run is an error", async () => {
  const { project, run } = await working();
  process.kill(hostPids(project)[0]!, "SIGKILL");
  expect(await run.child.exited).toBe(1);
  expect(run.display()).toContain("✗ The process that runs the agent ended");
});

test("a run that ends leaves no process behind", async () => {
  const { project, run } = await working();
  await release(project);
  expect(await run.child.exited).toBe(0);
  await allEnd(...hostPids(project));
  expect((await project.run("report", ["again"])).exitCode).toBe(0);
});

test("without job control the run stays in one process", async () => {
  const project = await newProject();
  expect(await start(project, "report", ["go"], { JOB_CONTROL: "off" }).child.exited).toBe(0);
  expect((await project.run("report", ["piped"])).exitCode).toBe(0);
  expect(hostPids(project)).toEqual([]);
});

test("ctrl+z stops only the screen: the command and the agent go on, and fg catches up", async () => {
  const run = shell("survivor");
  run.type(`${CLI} go\r`);
  await run.shows("Running");
  run.type("\x1a");
  await run.shows("Stopped");
  await Bun.write(join(shellProject.folder, "go"), "");
  const [session] = await shellProject.sessions();
  const path = join(shellProject.home, folderName(shellProject.folder), session!);
  await until(() => lastExchangeOf(path).at(-1)?.text.includes("went") || undefined);
  run.type("fg\r");
  await run.shows("went");
  await run.shows("% CPU");
  await leave(run);
  await until(() => (hostPids(shellProject).some(isAlive) ? undefined : true));
});
