import { afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import { chmodSync, existsSync } from "node:fs";
import { folderName } from "~/sessions/folder.ts";
import { isAlive, until } from "~test/support/background.ts";
import { createJobsProject, endStarted, type Project } from "~test/support/jobs.ts";
import { hostPids, hostsOver, shown, store } from "~test/support/open-task.ts";
import { finished } from "~test/support/project.ts";
import { DAY, passTime, promptsHeard, schedule, withClock } from "~test/support/schedules.ts";
import { startInTerminal } from "~test/support/terminal.ts";

setDefaultTimeout(30_000);

let project: Project;
beforeEach(async () => (project = await createJobsProject()));
afterEach(async () => {
  endStarted(project);
  await project.remove();
});

const daily = () => withClock(project, schedule("check the build"));

function run(args: string[]) {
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

async function sessionFolder() {
  const [session] = await project.sessions();
  return `${project.home}/${folderName(project.folder)}/${session}`;
}

async function inTheBackground() {
  const env = daily();
  const started = startInTerminal(project, ["-b", "go"], env);
  expect(await started.child.exited).toBe(0);
  await until(async () => ((await run(["cron"])).stdout.includes("09:00") ? true : undefined));
  return env;
}

test("enter in cron opens the conversation of a task whose process was killed", async () => {
  await inTheBackground();
  await until(() => (promptsHeard(project, "go").length > 0 ? true : undefined));
  await Bun.sleep(300);
  for (const pid of hostPids(project)) if (isAlive(pid)) process.kill(pid, "SIGKILL");
  await hostsOver(project);
  expect(store(project).read(1)?.end).toBeUndefined();
  const list = startInTerminal(project, ["cron"], { JOB_CONTROL: "off", ...withClock(project) });
  await list.shows("esc close");
  list.type("\r");
  await shown(list, /› go[\s\S]*1 schedule active · next/);
  list.type("\x03");
  await list.child.exited;
});

test("a background run that cannot write its session ends as failed", async () => {
  await inTheBackground();
  await Bun.sleep(300);
  const main = `${await sessionFolder()}/main.jsonl`;
  chmodSync(main, 0o400);
  try {
    await passTime(project, DAY);
    expect(await until(() => store(project).read(1)?.end)).toMatchObject({ kind: "failed" });
    await hostsOver(project);
  } finally {
    chmodSync(main, 0o600);
  }
});

test("removing the last schedule in cron removes the mark of its session", async () => {
  const chat = startInTerminal(project, ["-i", "go"], { JOB_CONTROL: "off", ...daily() });
  await shown(chat, /Started\.[\s\S]*Ask anything/);
  chat.type("\x03");
  await chat.child.exited;
  const mark = `${await sessionFolder()}/schedules`;
  expect(existsSync(mark)).toBe(true);
  const [id = ""] = (await run(["cron"])).stdout.split("\t");
  await run(["cron", "remove", id]);
  expect(existsSync(mark)).toBe(false);
});

test("a change of model keeps the schedule without a word about it", async () => {
  const chat = startInTerminal(project, ["-i", "go"], { JOB_CONTROL: "off", ...daily() });
  await shown(chat, /Started\.[\s\S]*Ask anything/);
  chat.type("/models\r");
  await shown(chat, "Choose the default model");
  chat.type("big");
  await shown(chat, /big/);
  chat.type("\r");
  await shown(chat, /Default model: alpha\/big[\s\S]*Ask anything/);
  chat.type("hello\r");
  await shown(chat, /Answer to hello[\s\S]*Ask anything/);
  expect(chat.display()).not.toContain("pauses 1 schedule");
  expect(chat.display()).not.toContain("Paused 1 schedule");
  chat.type("\x03");
  await chat.child.exited;
});
