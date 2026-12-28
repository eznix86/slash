import { afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import { basename, join } from "node:path";
import { folderName } from "~/sessions/folder.ts";
import { sessionNameFile } from "~/sessions/session-name.ts";
import { alertsIn } from "~test/support/alerts.ts";
import { until } from "~test/support/background.ts";
import { calls, createJobsProject, endStarted, heardIn, type Project } from "~test/support/jobs.ts";
import { hostsOver, store } from "~test/support/open-task.ts";
import { finished } from "~test/support/project.ts";
import { DAY, passTime, schedule, withClock } from "~test/support/schedules.ts";
import { startInTerminal } from "~test/support/terminal.ts";

setDefaultTimeout(30_000);

const LONG = 11_000;
const SHORT = 2_000;

let project: Project;
let alerts: string;
beforeEach(async () => {
  project = await createJobsProject();
  alerts = join(project.root, "alerts");
  await project.save({ notifications: true });
});
afterEach(async () => {
  endStarted(project);
  await project.remove();
});

const held = () => ({
  ALERT_FILE: alerts,
  HOLD_ANSWER: "1",
  ...withClock(project),
  ...calls(["bash", { command: "true" }]),
});

const asked = (requests: number) => until(() => (heardIn(project).length >= requests ? true : undefined));

const release = (how = "answer") => Bun.write(join(project.folder, "answer"), how);

async function start(args: string[]) {
  const run = startInTerminal(project, args, held());
  await asked(2);
  return run;
}

async function answered(args: string[], { after, how }: { after: number; how?: string }) {
  const run = await start(args);
  await passTime(project, after);
  await release(how);
  await run.child.exited;
}

test("a long run that finishes is told once, with the prompt and not the answer", async () => {
  await answered(["go"], { after: LONG });
  expect(alertsIn(alerts)).toEqual([{ title: "go", line: `Finished · ${basename(project.folder)}` }]);
});

test("a watched run in a named session is told by that name", async () => {
  const run = await start(["go"]);
  const [id] = await project.sessions();
  await sessionNameFile(join(project.home, folderName(project.folder), id!)).save("proxy check");
  await passTime(project, LONG);
  await release();
  await run.child.exited;
  expect(alertsIn(alerts)).toEqual([{ title: "proxy check", line: `Finished · ${basename(project.folder)}` }]);
});

test("a long run that fails is told as failed", async () => {
  await answered(["go"], { after: LONG, how: "fail" });
  expect(alertsIn(alerts)).toEqual([{ title: "go", line: `Failed · ${basename(project.folder)}` }]);
});

test("a short run is not told", async () => {
  await answered(["go"], { after: SHORT });
  expect(alertsIn(alerts)).toEqual([]);
});

test("nothing is told while notifications are off", async () => {
  await project.save({ notifications: false });
  await answered(["go"], { after: LONG });
  expect(alertsIn(alerts)).toEqual([]);
});

test("a run of a ! command is not told", async () => {
  await answered(["!", "true"], { after: LONG });
  expect(alertsIn(alerts)).toEqual([]);
});

test("a run without a terminal is not told", async () => {
  const child = Bun.spawn([...project.command, "go"], {
    cwd: project.folder,
    env: { ...project.env("report"), ...held() },
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  const ended = finished(child);
  await asked(2);
  await passTime(project, LONG);
  await release();
  expect((await ended).exitCode).toBe(0);
  expect(alertsIn(alerts)).toEqual([]);
});

test("a run that the user stops is not told", async () => {
  const run = await start(["go"]);
  await passTime(project, LONG);
  run.type("\x03");
  await run.child.exited;
  expect(alertsIn(alerts)).toEqual([]);
});

test("each long answer of a chat is told", async () => {
  const chat = await start(["-i", "go"]);
  await passTime(project, LONG);
  await release();
  await chat.shows("Ask anything");
  await until(() => (alertsIn(alerts).length > 0 ? true : undefined));
  expect(alertsIn(alerts)).toEqual([{ title: "go", line: `Finished · ${basename(project.folder)}` }]);
  chat.child.kill("SIGKILL");
  await chat.child.exited;
});

test("a run sent to the background is told by its task alone", async () => {
  const run = await start(["go"]);
  await passTime(project, LONG);
  run.type("\x02");
  await run.child.exited;
  await release();
  await until(() => store(project).read(1)?.end);
  await hostsOver(project);
  expect(alertsIn(alerts).map(({ title }) => title)).toEqual(["go"]);
});

test("a background run that the user watches to its end is told once", async () => {
  const env = held();
  const sent = Bun.spawn([...project.command, "-b", "go"], {
    cwd: project.folder,
    env: { ...project.env("report"), ...env },
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  await finished(sent);
  await asked(2);
  const screen = startInTerminal(project, ["tasks"], env);
  await screen.shows("↑↓ select");
  screen.type("\r");
  await screen.shows("steer");
  await passTime(project, LONG);
  await release();
  await until(() => (alertsIn(alerts).length > 0 ? true : undefined));
  await screen.shows("Ask anything");
  screen.type("\x1b");
  await screen.child.exited;
  await hostsOver(project);
  expect(alertsIn(alerts)).toEqual([{ title: "go", line: `Finished · ${basename(project.folder)}` }]);
});

test("a long scheduled run in an open chat gives only its own alert", async () => {
  const env = { ALERT_FILE: alerts, HOLD_NOTICE: "1", ...withClock(project, schedule("say hello")) };
  const chat = startInTerminal(project, ["-i", "go"], env);
  await chat.shows("Ask anything");
  const idle = chat.raw().length;
  await passTime(project, DAY);
  await asked(3);
  await chat.writes("Thinking", idle);
  await passTime(project, DAY + LONG);
  await release();
  await chat.shows("Ask anything", 2);
  expect(alertsIn(alerts)).toEqual([
    { title: "say hello", line: `Scheduled run finished · ${basename(project.folder)}` },
  ]);
  chat.child.kill("SIGKILL");
  await chat.child.exited;
});
