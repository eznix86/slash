import { afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { openTaskStore } from "~/tasks/store.ts";
import { until } from "~test/support/background.ts";
import { press } from "~test/support/delete-sessions.ts";
import { calls, createJobsProject, endStarted, heardIn, type Project } from "~test/support/jobs.ts";
import { startInTerminal } from "~test/support/terminal.ts";

setDefaultTimeout(30_000);

let project: Project;
beforeEach(async () => (project = await createJobsProject()));
afterEach(async () => {
  endStarted(project);
  await project.remove();
});

const asking =
  "(while :; do stty size </dev/tty >size; sleep 0.1; done) 2>/dev/null & " +
  "printf 'name: '; read a; echo got-$a; read b; echo bye-$b";

const size = () => {
  const file = `${project.folder}/size`;
  return existsSync(file) ? readFileSync(file, "utf8").trim() : "";
};

const sized = (expected: string) => until(() => size() === expected || undefined);

const places: [string, Record<string, string>][] = [
  ["in one process", { JOB_CONTROL: "off" }],
  ["in a host", {}],
];

for (const [name, env] of places) {
  test(`the user opens a terminal from the list, types, and leaves it running, ${name}`, async () => {
    const opening = calls(["terminal", { action: "open", command: asking, until: "name:" }]);
    const run = startInTerminal(project, ["-i", "go"], { ...env, ...opening, HOME: project.root });
    await until(() => /Started[\s\S]*Ask anything[\s\S]*1 terminal /.test(run.display()) || undefined);
    await sized("30 100");
    run.type("/tasks\r");
    await run.shows("enter types in it · ctrl+] leaves · x twice stops · esc back");
    run.type("\r");
    await run.writes("\x1b[?1049h", 0);
    await sized("40 120");
    run.type("Ada\r");
    await run.shows("got-Ada");
    run.type("\x1d");
    await run.shows("Left the terminal. Its program goes on");
    await sized("30 100");
    run.type("\x1b");
    await until(() => run.display().includes("Ask anything") || undefined);
    run.type("after\r");
    await run.shows("Answer to after");
    await until(() => /Answer to after[\s\S]*Ask anything/.test(run.screen()) || undefined);
    expect(run.screen()).toContain("● You typed in t1");
    const heard = heardIn(project).at(-1)!.join("\n");
    expect(heard).toContain("The user typed in your terminal t1");
    expect(heard).not.toContain("Ada");

    const from = run.raw().length;
    run.type("/tasks\r");
    await until(() => Bun.stripANSI(run.raw().slice(from)).includes("enter types in it") || undefined);
    run.type("\r");
    await run.writes("\x1b[?1049h", from);
    run.type("Bo\r");
    await run.shows("t1 has ended · enter goes back");
    run.type("\r");
    await run.shows("The program ended · exit 0");
    run.type("\x1b");
    await until(() => run.display().includes("Ask anything") || undefined);
    run.type("\x04");
    expect(await run.child.exited).toBe(0);
  });
}

test("the task list shows the terminals of a task, prints their screen and closes them", async () => {
  const env = calls(["terminal", { action: "open", command: "printf 'up %s' $((40+2)); cat", until: "up 42" }]);
  const child = Bun.spawn([...project.command, "-b", "go"], {
    cwd: project.folder,
    env: { ...project.env("report"), ...env, HOLD_ANSWER: "1", HOME: project.root },
    stdout: "ignore",
    stderr: "ignore",
  });
  expect(await child.exited).toBe(0);
  const store = openTaskStore({ directory: project.home });
  await until(() => heardIn(project).length >= 2 || undefined);

  const reading = startInTerminal(project, ["tasks"], { HOME: project.root });
  await reading.shows("t1 · printf");
  reading.type("\x1b[B");
  await reading.shows("enter read · x close");
  reading.type("\r");
  await reading.shows("up 42");
  await reading.shows("To type in it, open task 1 first");
  expect(await reading.child.exited).toBe(0);
  expect(store.read(1)?.end).toBeUndefined();

  const closing = startInTerminal(project, ["tasks"], { HOME: project.root });
  await closing.shows("t1 · printf");
  closing.type("\x1b[B");
  await closing.shows("x close");
  await press(closing, "x");
  expect(closing.display()).toContain("press x again to close");
  await press(closing, "x");
  await until(() => !closing.display().includes("t1 ·") || undefined);
  closing.type("\x1b");
  expect(await closing.child.exited).toBe(0);
  await Bun.write(`${project.folder}/answer`, "");
  await until(() => store.read(1)?.end);
});

test("ctrl+b takes the open terminals along to the background", async () => {
  const opening = calls(["terminal", { action: "open", command: "printf 'up %s' $((40+2)); cat", until: "up 42" }]);
  const run = startInTerminal(project, ["go"], { ...opening, HOLD_ANSWER: "1", HOME: project.root });
  await until(() => heardIn(project).length >= 2 || undefined);
  run.type("\x02");
  expect(await run.child.exited).toBe(0);

  const listing = startInTerminal(project, ["tasks"], { HOME: project.root });
  await listing.shows("t1 · printf");
  listing.type("\x1b");
  expect(await listing.child.exited).toBe(0);
  await Bun.write(`${project.folder}/answer`, "");
  await until(() => openTaskStore({ directory: project.home }).read(1)?.end);
});
