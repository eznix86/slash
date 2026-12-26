import { afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import { isAlive, until } from "~test/support/background.ts";
import { bash, calls, createJobsProject, endStarted, gone, heardIn, pidsIn, type Project } from "~test/support/jobs.ts";
import { startInTerminal } from "~test/support/terminal.ts";

setDefaultTimeout(30_000);

let project: Project;
beforeEach(async () => (project = await createJobsProject()));
afterEach(async () => {
  endStarted(project);
  await project.remove();
});

const gated =
  "echo $$ > pids; echo $$ >> pids; while [ ! -f go ] && [ $SECONDS -lt 40 ]; do sleep 0.05; done; echo went";

function chat(env: Record<string, string>) {
  const run = startInTerminal(project, ["-i", "go"], env);
  return {
    ...run,
    shown: (part: string | RegExp) =>
      until(() => {
        const screen = run.display();
        return (typeof part === "string" ? screen.includes(part) : part.test(screen)) || undefined;
      }),
  };
}

test.each([
  ["in one process", { JOB_CONTROL: "off" }, ""],
  ["in a host", {} as Record<string, string>, " · ctrl+b keeps it"],
])("enter on nothing and ctrl+d ask before they stop the work, %s", async (_name, env, keeps) => {
  const run = chat({ ...env, ...calls(bash(gated)) });
  await run.shown(/Ask anything\s+1 command +↓ open/);
  run.type("\r");
  await run.shown(`Enter again stops 1 command${keeps}`);
  run.type("\x04");
  await run.shown(`Ctrl+D again stops 1 command${keeps}`);
  expect(run.child.exitCode).toBeNull();
  run.type("\x04");

  expect(await run.child.exited).toBe(0);
  await gone(pidsIn(project));
});

test("a word that switches asks with a second enter, and the same model stops nothing", async () => {
  const run = chat(calls(bash(gated)));
  await run.shown(/Ask anything\s+1 command +↓ open/);
  run.type("/models\r");
  await run.shown("Enter again stops 1 command");
  await run.shown("› /models");
  run.type("\r");
  await run.shown("Choose the default model");
  run.type("\r");
  await run.shown(/Default model:[\s\S]*Ask anything\s+1 command +↓ open/);
  expect(run.display()).not.toContain("Stopped 1 command");
  expect(pidsIn(project).every(isAlive)).toBe(true);

  run.type("/new\r");
  await run.shown(/Enter again stops 1 command[^\n]*\n› \/new/);
  expect(pidsIn(project).every(isAlive)).toBe(true);
  run.type("\r");
  await run.shown("Stopped 1 command");
  await gone(pidsIn(project));
  run.type("\x04");
  expect(await run.child.exited).toBe(0);
});

test("a word of the chat typed into a run that started by itself is not sent to the model", async () => {
  const run = chat({ HOLD_NOTICE: "1", ...calls(bash(gated)) });
  await run.shown(/Ask anything\s+1 command +↓ open/);
  await Bun.write(`${project.folder}/go`, "");
  await until(() => (heardIn(project).length >= 3 ? true : undefined));
  await run.shown("Thinking");
  run.type("/tasks\r");
  await run.shown("/tasks waits at the prompt");
  await Bun.write(`${project.folder}/answer`, "");
  await run.shown(/Heard:[\s\S]*› \/tasks/);

  expect(heardIn(project).flat()).not.toContain("tasks");
  expect(heardIn(project).flat()).not.toContain("/tasks");
  run.type("\x15\x04");
  expect(await run.child.exited).toBe(0);
});
