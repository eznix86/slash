import { afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import { basename, join } from "node:path";
import { notifySendCommand, osascriptCommand } from "~/support/alert.ts";
import { alertsIn } from "~test/support/alerts.ts";
import { until } from "~test/support/background.ts";
import { calls, createJobsProject, endStarted, type Project } from "~test/support/jobs.ts";
import { hostsOver, store } from "~test/support/open-task.ts";
import { finished } from "~test/support/project.ts";
import { DAY, passTime, schedule, withClock } from "~test/support/schedules.ts";
import { startInTerminal } from "~test/support/terminal.ts";

setDefaultTimeout(20_000);

let project: Project;
let alerts: string;
beforeEach(async () => {
  project = await createJobsProject();
  alerts = join(project.root, "alerts");
  await turn(true);
});
afterEach(async () => {
  endStarted(project);
  await project.remove();
});

const turn = (on: boolean) => project.save({ notifications: on });

function run(args: string[], env: Record<string, string> = {}) {
  return finished(
    Bun.spawn([...project.command, ...args], {
      cwd: project.folder,
      env: { ...project.env("report"), ALERT_FILE: alerts, ...env },
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
    }),
  );
}

async function ran(prompt: string) {
  await run(["-b", prompt]);
  await until(() => store(project).read(1)?.end);
  await hostsOver(project);
}

test("a background job that ends is told with the first line of its report", async () => {
  await ran("go");
  expect(alertsIn(alerts)).toEqual([{ title: "go", line: "Finished · Started." }]);
});

const held = { HOLD_ANSWER: "1", ...calls(["bash", { command: "true" }]) };

test("a background task that fails is told as failed", async () => {
  await Bun.write(join(project.folder, "answer"), "fail");
  await run(["-b", "go"], held);
  await until(() => (alertsIn(alerts).length > 0 ? true : undefined));
  expect(alertsIn(alerts)).toEqual([{ title: "go", line: `Failed · ${basename(project.folder)}` }]);
  await hostsOver(project);
});

test("a task that the user stops is not told", async () => {
  await run(["-b", "go"], held);
  await run(["tasks", "stop", "1"]);
  await hostsOver(project);
  expect(store(project).read(1)?.end).toMatchObject({ kind: "stopped" });
  expect(alertsIn(alerts)).toEqual([]);
});

test("nothing is told while the setting is off", async () => {
  await turn(false);
  await ran("go");
  expect(alertsIn(alerts)).toEqual([]);
});

test("a scheduled run in an open chat is told when it ends", async () => {
  const env = { ALERT_FILE: alerts, ...withClock(project, schedule("say hello")) };
  const chat = startInTerminal(project, ["-i", "go"], env);
  await chat.shows("Started.");
  await chat.shows("Ask anything");
  expect(alertsIn(alerts)).toEqual([]);
  await passTime(project, DAY);
  await until(() => (alertsIn(alerts).length > 0 ? true : undefined));
  expect(alertsIn(alerts)).toEqual([
    { title: "say hello", line: `Scheduled run finished · ${basename(project.folder)}` },
  ]);
  chat.child.kill("SIGKILL");
  await chat.child.exited;
});

test("a background task that stays for its schedule says once that it waits for the next one", async () => {
  const env = withClock(project, schedule("say hello"));
  await run(["-b", "go"], env);
  await until(() => (alertsIn(alerts).length > 0 ? true : undefined));
  await passTime(project, DAY);
  await until(() => (alertsIn(alerts).length > 1 ? true : undefined));
  await run(["tasks", "stop", "1"], env);
  await hostsOver(project);
  expect(alertsIn(alerts)).toEqual([
    { title: "go", line: `Waits for its next schedule · ${basename(project.folder)}` },
    { title: "say hello", line: `Scheduled run finished · ${basename(project.folder)}` },
  ]);
});

test("the texts reach osascript as arguments and are never part of the script", () => {
  const hostile = { title: '" & (do shell script "x") & "', line: "-e" };
  const plain = osascriptCommand({ title: "a", line: "b" });
  const command = osascriptCommand(hostile);
  expect(command.slice(-3)).toEqual(["--", hostile.title, hostile.line]);
  expect(command.slice(0, -3)).toEqual(plain.slice(0, -3));
});

test("no text can become an option of notify-send, and the body is shown as written", () => {
  const command = notifySendCommand({ title: "--urgency=critical", line: "-t <b>a & b</b> \\n" });
  expect(command.slice(-3)).toEqual(["--", "--urgency=critical", "-t &lt;b&gt;a &amp; b&lt;/b&gt; \\\\n"]);
});
