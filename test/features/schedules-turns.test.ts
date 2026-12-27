import { afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import { until } from "~test/support/background.ts";
import { folderName } from "~/sessions/folder.ts";
import { bash, createJobsProject, endStarted, heardIn, type Project } from "~test/support/jobs.ts";
import { DAY, passTime, promptsHeard, schedule, withClock } from "~test/support/schedules.ts";
import { startInTerminal } from "~test/support/terminal.ts";
import { shown } from "~test/support/open-task.ts";

setDefaultTimeout(30_000);

let project: Project;
beforeEach(async () => (project = await createJobsProject()));
afterEach(async () => {
  endStarted(project);
  await project.remove();
});

const chat = (env: Record<string, string>, args = ["-i", "go"]) => startInTerminal(project, args, env);
const create = () => schedule("check the build");
const gated = "echo $$ > pids; while [ ! -f go ] && [ $SECONDS -lt 40 ]; do sleep 0.05; done";

test("a failed run is marked, and five in a row pause the schedule", async () => {
  const env = withClock(project, schedule("poll", "*/10 * * * *"));
  const run = chat({ ...env, HOLD_NOTICE: "1", JOB_CONTROL: "off" });
  await shown(run, /Started\.[\s\S]*Ask anything/);
  await Bun.write(`${project.folder}/answer`, "fail");
  for (let failure = 1; failure <= 5; failure++) {
    await passTime(project, failure * 11 * 60_000);
    await until(() => (run.display().split("● poll · failed").length - 1 === failure ? true : undefined));
  }
  await shown(run, /● poll · paused after 5 failures[\s\S]*Ask anything/);
  await until(() => (run.display().split("Run failed").length - 1 === 5 ? true : undefined));
  await passTime(project, DAY);
  await Bun.sleep(300);
  expect(promptsHeard(project, "is due")).toHaveLength(5);
  await shown(run, /Ask anything\s*$/);
  run.type("/cron\r");
  await shown(run, /poll {2}every 10 minutes · paused after 5 failures/);
  run.type("\x1b");
  await shown(run, /Ask anything\s*$/);
  run.type("\x04");
  expect(await run.child.exited).toBe(0);
});

test("a working chat gets the message at its next step", async () => {
  const env = withClock(project, create());
  const run = chat({ ...env, HOLD_ANSWER: "1", JOB_CONTROL: "off" });
  await shown(run, /Scheduled check the build/);
  await until(() => (heardIn(project).length === 2 ? true : undefined));
  await passTime(project, DAY);
  await shown(run, /● check the build · scheduled|Working|Thinking/);
  await Bun.sleep(300);
  expect(promptsHeard(project, "is due")).toHaveLength(0);
  await Bun.write(`${project.folder}/answer`, "");
  await shown(run, /● check the build · scheduled[\s\S]*Heard: Scheduled "check the build" is due[\s\S]*Ask anything/);
  run.type("\x03");
  await run.child.exited;
});

test("a chat that starts a schedule is not told that it has not started", async () => {
  const run = chat({ ...withClock(project, create()), JOB_CONTROL: "off" });
  await shown(run, /Started\.[\s\S]*Ask anything/);
  run.type("\x03");
  await run.child.exited;
  const [session] = await project.sessions();
  const written = await Bun.file(`${project.home}/${folderName(project.folder)}/${session}/main.jsonl`).text();
  expect(written).toContain("Each scheduled run costs money.");
  expect(written).not.toContain("has not started");
});

test("leaving with a command and a schedule asks in one sentence", async () => {
  const env = withClock(project, create(), bash(gated));
  const run = chat(env);
  await shown(run, /Ask anything\s+1 command +↓ open/);
  run.type("/new\r");
  await shown(run, "Enter again stops 1 command and pauses 1 schedule");
  run.type("\x1b");
  await shown(run, "Esc again stops 1 command and pauses 1 schedule · ctrl+b keeps them running");
  run.type("\x1b");
  expect(await run.child.exited).toBe(0);
  expect(run.display()).toContain("Stopped 1 command and paused 1 schedule");
});

test("a scheduled turn is printed with its line when the conversation is opened again", async () => {
  const run = chat({ ...withClock(project, create()), JOB_CONTROL: "off" });
  await shown(run, /Scheduled check the build[\s\S]*Ask anything/);
  await passTime(project, DAY);
  await shown(run, /● check the build · scheduled[\s\S]*Ask anything\s*$/);
  run.child.kill("SIGKILL");
  await run.child.exited;
  const again = chat(withClock(project, create()), ["-i"]);
  await shown(again, /Ask anything/);
  expect(again.display()).toMatch(/● check the build · scheduled[^\n]*\n\nHeard: Scheduled "check the build" is due/);
  again.child.kill("SIGKILL");
  await again.child.exited;
});
