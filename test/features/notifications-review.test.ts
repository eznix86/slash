import { afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import { join } from "node:path";
import { connectMessages } from "~/support/socket-messages.ts";
import { PROTOCOL_VERSION } from "~/tasks/protocol.ts";
import { HOST_FLAG } from "~/tasks/start-host.ts";
import { alertsIn } from "~test/support/alerts.ts";
import { until } from "~test/support/background.ts";
import { createJobsProject, endStarted, type Project } from "~test/support/jobs.ts";
import { hostsOver, openFirst, store } from "~test/support/open-task.ts";
import { finished } from "~test/support/project.ts";
import { DAY, passTime, schedule, withClock } from "~test/support/schedules.ts";
import { startInTerminal } from "~test/support/terminal.ts";

setDefaultTimeout(20_000);

let project: Project;
let alerts: string;
beforeEach(async () => {
  project = await createJobsProject();
  alerts = join(project.root, "alerts");
  await Bun.write(join(project.home, "settings.json"), JSON.stringify({ notifications: true }));
});
afterEach(async () => {
  endStarted(project);
  await project.remove();
});

const envWith = (env: Record<string, string>) => ({ ...project.env("report"), ALERT_FILE: alerts, ...env });
const run = (args: string[], env: Record<string, string>) =>
  finished(
    Bun.spawn([...project.command, ...args], {
      cwd: project.folder,
      env: envWith(env),
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
    }),
  );
const told = (count: number) => until(() => (alertsIn(alerts).length >= count ? true : undefined));
const titles = () => alertsIn(alerts).map((alert) => alert.title);

async function stopped(env: Record<string, string>) {
  await Bun.sleep(500);
  await run(["tasks", "stop", "1"], env);
  await hostsOver(project);
}

test("the last single time of a background task is told once, as the end of the task", async () => {
  const at = new Date(Date.now() + DAY / 2).toISOString().slice(0, 16);
  const env = withClock(project, schedule("say hello", at));
  await run(["-b", "go"], env);
  await told(1);
  await passTime(project, DAY);
  await until(() => store(project).read(1)?.end);
  await hostsOver(project);
  expect(titles()).toEqual(["/ task 1 waits for its next schedule", "/ task 1 finished"]);
});

test("schedules that are due together make one run and one alert", async () => {
  const env = { ALERT_FILE: alerts, ...withClock(project, schedule("one"), schedule("two"), schedule("three")) };
  const chat = startInTerminal(project, ["-i", "go"], env);
  await chat.shows("Ask anything");
  await passTime(project, DAY);
  await told(1);
  await Bun.sleep(500);
  chat.child.kill("SIGKILL");
  await chat.child.exited;
  expect(alertsIn(alerts)).toEqual([{ title: "/ scheduled run finished", line: "one, two, three" }]);
});

test("a task that went idle on a screen is not said to wait after the next run", async () => {
  const env = { ALERT_FILE: alerts, HOLD_ANSWER: "1", ...withClock(project, schedule("say hello")) };
  await run(["-b", "go"], env);
  const screen = await openFirst(project);
  await Bun.write(join(project.folder, "answer"), "");
  await screen.shows("Ask anything");
  screen.child.kill("SIGKILL");
  await screen.child.exited;
  await passTime(project, DAY);
  await told(1);
  await stopped(env);
  expect(titles()).toEqual(["/ scheduled run finished"]);
});

test("an idle chat that goes to the background is not said to wait after the next run", async () => {
  const env = { ALERT_FILE: alerts, ...withClock(project, schedule("say hello")) };
  const chat = startInTerminal(project, ["-i", "go"], env);
  await chat.shows("Started.");
  await chat.shows("Ask anything");
  chat.type("\x02");
  expect(await chat.child.exited).toBe(0);
  await passTime(project, DAY);
  await told(1);
  await stopped(env);
  expect(titles()).toEqual(["/ scheduled run finished"]);
});

test("a run that ends before its starter has left is still told", async () => {
  const socket = store(project).newSocketPath();
  const host = Bun.spawn([...project.command, HOST_FLAG, socket], {
    cwd: project.folder,
    env: envWith({}),
    stdin: "ignore",
    stdout: "ignore",
    stderr: "ignore",
  });
  try {
    const connection = await until(() => connectMessages(socket, PROTOCOL_VERSION).catch(() => undefined));
    const session = { kind: "aside" };
    const start = { kind: "start", place: "folder", session, offersWaysOut: false, person: true, measures: "process" };
    const claimed = Promise.withResolvers<unknown>();
    void connection.ask(start, claimed.resolve).catch(claimed.reject);
    await claimed.promise;
    await connection.ask({ kind: "open", model: { provider: "alpha", modelId: "small" }, announce: false });
    await connection.ask({ kind: "background", draft: "", pending: "go" });
    await until(async () => {
      const ping = (await connection.ask({ kind: "ping" })) as { state?: string };
      return ping.state === "waiting" || undefined;
    });
    await connection.ask({ kind: "detach" });
    connection.close();
    await host.exited;
  } finally {
    host.kill("SIGKILL");
  }
  expect(titles()).toEqual(["/ task 1 finished"]);
});
