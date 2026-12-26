import { afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import { hostPids, hostsOver, shown, store } from "~test/support/open-task.ts";
import { folderName } from "~/sessions/folder.ts";
import { isAlive, until } from "~test/support/background.ts";
import { createJobsProject, endStarted, type Project } from "~test/support/jobs.ts";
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

function run(args: string[], env: Record<string, string>) {
  return finished(
    Bun.spawn([...project.command, ...args], {
      cwd: project.folder,
      env: { ...project.env("report"), ...env },
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
    }),
  );
}

async function written() {
  const [session] = await project.sessions();
  return Bun.file(`${project.home}/${folderName(project.folder)}/${session}/main.jsonl`).text();
}

const due = (count: number) => until(() => (promptsHeard(project, "is due").length >= count ? true : undefined));
const at = (when: string) => schedule("say hello", when);

test("a single run does not wait for its schedule and says where it starts", async () => {
  const single = await run(["go"], withClock(project, at("0 9 * * *")));
  expect(single.exitCode).toBe(0);
  expect(single.stderr).toContain("1 schedule waits · / -i starts it");
  expect(await written()).toContain("has not started. It starts when this session is open in a chat (/ -i)");
  const [list] = (await run(["cron"], withClock(project))).stdout.split("\n");
  expect(list).toContain("say hello\tevery day at 09:00\tpaused");
});

test("a background run stays while it has schedules, and a single time ends it", async () => {
  const env = withClock(project, at("2099-01-01T09:00"));
  expect((await run(["-b", "go"], env)).exitCode).toBe(0);
  await until(async () => ((await run(["cron"], env)).stdout.includes("2099-01-01") ? true : undefined));
  expect(store(project).read(1)?.end).toBeUndefined();
  expect(hostPids(project).some(isAlive)).toBe(true);
  expect(await written()).not.toContain("has not started");
  await passTime(project, 100 * 365 * DAY);
  await due(1);
  expect(await until(() => store(project).read(1)?.end)).toMatchObject({ kind: "finished" });
  await hostsOver(project);
});

test("ctrl+b at the prompt keeps the chat with its schedule, and stopping the task pauses it", async () => {
  const env = withClock(project, at("*/10 * * * *"));
  const chat = startInTerminal(project, ["-i", "go"], env);
  await shown(chat, /Started\.[\s\S]*Ask anything/);
  chat.type("\x02");
  expect(await chat.child.exited).toBe(0);
  expect(chat.display()).toContain("Task 1 goes on in the background");
  await passTime(project, 11 * 60_000);
  await due(1);
  expect(store(project).read(1)?.end).toBeUndefined();
  expect((await run(["tasks", "stop", "1"], env)).stderr).toContain("Task 1 stopped");
  expect((await run(["cron"], env)).stdout).toContain("\tpaused\t");
  await hostsOver(project);
});

test("leaving an opened task with esc twice pauses its schedule and ends it", async () => {
  const env = withClock(project, at("0 9 * * *"));
  expect((await run(["-b", "go"], env)).exitCode).toBe(0);
  await until(async () => ((await run(["cron"], env)).stdout.includes("09:00") ? true : undefined));
  const list = startInTerminal(project, ["tasks"], env);
  await list.shows("schedule · next");
  list.type("\r");
  await shown(list, /1 schedule active · next [\s\S]*Ask anything/);
  list.type("\x1b");
  await shown(list, "Esc again pauses 1 schedule · ctrl+b keeps it running");
  list.type("\x1b");
  expect(await list.child.exited).toBe(0);
  expect((await run(["cron"], env)).stdout).toContain("\tpaused\t");
  await hostsOver(project);
});

const refused: [string, object, RegExp][] = [
  ["six fields", { action: "create", when: "* * * * * *", title: "t", prompt: "p" }, /shortest interval is one minute/],
  ["a past time", { action: "create", when: "2000-01-01T09:00", title: "t", prompt: "p" }, /is in the past/],
  ["an unknown id", { action: "remove", id: "nothing" }, /No schedule nothing/],
];

test.each(refused)("the tool refuses %s", async (_name, args, message) => {
  const chat = startInTerminal(project, ["-i", "go"], withClock(project, ["schedule", args]));
  await shown(chat, /Ask anything\s*$/);
  chat.type("\x04");
  await chat.child.exited;
  expect(chat.display()).toMatch(message);
});

test("a conversation holds twenty schedules at most", async () => {
  const many = Array.from({ length: 21 }, (_, index) => schedule(`number ${index}`));
  const chat = startInTerminal(project, ["-i", "go"], withClock(project, ...many));
  await shown(chat, /Started\.[\s\S]*Ask anything/);
  chat.type("\x03");
  await chat.child.exited;
  const listed = (await run(["cron"], withClock(project))).stdout.trimEnd().split("\n");
  expect(listed).toHaveLength(20);
});
