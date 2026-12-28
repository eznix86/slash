import { afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import { press } from "~test/support/delete-sessions.ts";
import { createJobsProject, endStarted, type Project } from "~test/support/jobs.ts";
import { shown } from "~test/support/open-task.ts";
import { finished } from "~test/support/project.ts";
import { schedule, withClock } from "~test/support/schedules.ts";
import { startInTerminal } from "~test/support/terminal.ts";

setDefaultTimeout(30_000);

let project: Project;
beforeEach(async () => (project = await createJobsProject()));
afterEach(async () => {
  endStarted(project);
  await project.remove();
});

const alone = { JOB_CONTROL: "off" };

function plain(...args: string[]) {
  return finished(
    Bun.spawn([...project.command, ...args], {
      cwd: project.folder,
      env: { ...project.env("report"), ...withClock(project) },
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
    }),
  );
}

async function chatWith(env: Record<string, string>) {
  const run = startInTerminal(project, ["-i", "go"], { ...env, ...withClock(project, schedule("check the build")) });
  await shown(run, /Started\.[\s\S]*Ask anything/);
  return run;
}

const rows = async () =>
  (await plain("cron")).stdout
    .trimEnd()
    .split("\n")
    .map((line) => line.split("\t"));

test("cron lists what every session holds, paused once its chat is gone, and remove takes one away", async () => {
  expect((await plain("cron")).stdout).toBe("No schedules\n");
  const run = await chatWith(alone);
  const [[id, title, when, next, folder] = []] = await rows();
  expect([title, when]).toEqual(["check the build", "every day at 09:00"]);
  expect(new Date(next!).getUTCHours()).toBe(9);
  expect(folder).toBe(project.folder);
  const refused = await plain("cron", "remove", id!);
  expect(refused.stderr).toContain('"check the build" is open in another run. Remove it there with / cron.');
  run.type("\x03");
  expect(await run.child.exited).toBe(0);
  expect((await rows())[0]![3]).toBe("paused");
  expect((await plain("cron", "remove", id!)).stderr).toContain("Removed: check the build");
  expect((await plain("cron")).stdout).toBe("No schedules\n");
  expect((await plain("cron", "remove", id!)).stderr).toContain(`Unknown schedule: ${id}`);
});

test("removing a schedule of a chat in another process goes through its host", async () => {
  const run = await chatWith({});
  const [[id] = []] = await rows();
  expect((await plain("cron", "remove", id!)).exitCode).toBe(0);
  expect((await plain("cron")).stdout).toBe("No schedules\n");
  run.type("\x04");
  expect(await run.child.exited).toBe(0);
});

test("the list opens the conversation of a schedule, and x twice removes it", async () => {
  const first = await chatWith(alone);
  first.type("\x03");
  await first.child.exited;
  const list = startInTerminal(project, ["cron"], { ...alone, ...withClock(project) });
  await list.shows("esc close");
  expect(list.display()).toMatch(/Schedules\n\n› \w{6} {2}check the build {2}every day at 09:00 · paused · \S+/);
  expect(list.display()).toContain("↑↓ select · enter open · x remove · esc close");
  await press(list, "\r");
  await shown(list, /› go[\s\S]*Started\.[\s\S]*1 schedule active · next/);
  list.type("/cron\r");
  await shown(list, "esc close");
  await press(list, "x");
  expect(list.display()).toContain("press x again to remove");
  await press(list, "x");
  await shown(list, "No schedules");
  list.type("\x1b");
  await shown(list, /Ask anything\s*$/);
  list.type("\x04");
  expect(await list.child.exited).toBe(0);
  expect((await plain("cron")).stdout).toBe("No schedules\n");
});

test("tasks shows the schedules of this chat, and opening another run asks a second enter", async () => {
  expect((await plain("-b", "elsewhere")).exitCode).toBe(0);
  const run = await chatWith(alone);
  run.type("/tasks\r");
  await shown(run, "esc back");
  expect(run.display()).toMatch(/Schedules\n› check the build +schedule · next (\w+ \d+ )?09:00/);
  await press(run, "\x1b[B");
  await press(run, "c");
  await shown(run, "Enter again pauses 1 schedule");
  expect(run.display()).toContain("esc back");
  await press(run, "c");
  await shown(run, "Paused 1 schedule");
  run.type("\x04");
  await run.child.exited;
});
