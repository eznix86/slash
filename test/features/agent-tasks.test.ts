import { expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { doing, startOf, task, useAgentTasks } from "~test/support/agent-tasks.ts";
import { release } from "~test/support/open-task.ts";

setDefaultTimeout(30_000);
const { project, records, ended, answerOf, ran } = useAgentTasks();

test("a single run starts a task with its own number and session, which lives on and saw nothing else", async () => {
  const single = await ran([doing(startOf("wait, then say it"))]);

  expect(single.exitCode).toBe(0);
  expect(single.stdout).toContain("Started task 1. The user can follow it with / tasks");
  const [record] = records();
  expect(record).toMatchObject({ id: 1, title: "wait, then say it", announces: true, fromForeground: false });
  expect(record!.end).toBeUndefined();
  expect(await project().sessions()).toHaveLength(2);
  await release(project());
  expect(await ended(1)).toMatchObject({ kind: "finished" });
  expect(answerOf(1)).toBe("small heard 1: wait, then say it");
});

test("a replay after a crash does not start the same task again", async () => {
  const env = { CRASH_AFTER_START: "1" };
  const crashed = await ran([doing(startOf("wait once"))], env);
  expect(crashed.exitCode).not.toBe(0);
  expect(records()).toHaveLength(1);

  const resumed = await ran(["and now"], env);

  expect(resumed.stdout).toContain("Started task 1.");
  expect(records()).toHaveLength(1);
});

test("list and read show the tasks of this folder and those started here, with the end of the last answer", async () => {
  const other = join(project().root, "other");
  const elsewhere = join(project().root, "elsewhere");
  mkdirSync(other);
  mkdirSync(elsewhere);
  await ran(["-b", "theirs"], {}, elsewhere);
  await ran(["-b", `long ${"x".repeat(4100)} tail`]);
  await ended(2);

  await ran([doing(startOf("say it over there", { folder: "../other" }))]);
  await ended(3);
  const seen = await ran([
    doing(task("list"), task("read", { id: 3 }), task("read", { id: 2 }), task("read", { id: 1 })),
  ]);

  expect(records()[2]).toMatchObject({ folder: other });
  const [list, started, long, refused] = seen.stdout.split("\n---\n");
  expect(list!.split("\n")).toEqual([
    expect.stringMatching(/^3 · finished · .*other · started here · say it over there$/),
    expect.stringMatching(/^2 · finished · .*project · long x+…$/),
  ]);
  expect(started).toEndWith("small heard 1: say it over there");
  expect(long).toContain("[the start is cut]\nx");
  expect(long).toContain("x tail");
  expect(long!.length).toBeLessThan(4200);
  expect(refused).toContain("No task 1 in this folder or started by this conversation");
});

test("a wrong model or folder is refused, and no task starts", async () => {
  const { stdout } = await ran([doing(startOf("a", { model: "nowhere" }), startOf("b", { folder: "missing" }))]);

  expect(stdout).toContain("Unknown model: nowhere. Use provider/id, or see / models. Connected models: alpha/small");
  expect(stdout).toContain(`No such folder: ${project().folder}/missing`);
  expect(records()).toEqual([]);
});

test("a task uses the model that was asked for", async () => {
  await ran([doing(startOf("say it", { model: "big" }))]);
  await ended(1);

  expect(answerOf(1)).toBe("big heard 1: say it");
});

test("a task is named by its title, and ~ starts a folder under home", async () => {
  const home = join(project().root, "me");
  mkdirSync(join(home, "there"), { recursive: true });
  const prompt = "a very long first line that says everything the task needs to know";
  await ran([doing(startOf(prompt, { title: "Fix the login", folder: "~/there" }))], { HOME: home });
  await ended(1);

  expect(records()[0]).toMatchObject({ title: "Fix the login", folder: join(home, "there") });
});

test("a task without a title is refused", async () => {
  const { stdout } = await ran([doing(task("start", { prompt: "say it" }))]);

  expect(stdout).toContain("start needs a title");
  expect(records()).toEqual([]);
});
