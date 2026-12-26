import { expect, setDefaultTimeout, test } from "bun:test";
import { press } from "~test/support/delete-sessions.ts";
import { useBackground } from "~test/support/background.ts";
import { startInTerminal } from "~test/support/terminal.ts";

setDefaultTimeout(20_000);
const { project, store, release, start, asked, ended } = useBackground();
const DOWN = "\x1b[B";

async function list(args = ["tasks"]) {
  const run = startInTerminal(project(), args);
  await run.shows("esc close");
  return run;
}

test("the list shows running tasks first, refreshes, and enter prints the exchange", async () => {
  await start("held", "fix the login test");
  await start("report", "write the changelog");
  await ended(2);
  const run = await list();
  expect(run.display()).toMatch(
    /› 1  fix the login test   +running \d+s · \S+\n  2  write the changelog  finished \d\d:\d\d/,
  );
  expect(run.display()).toContain("↑↓ select · enter open · x stop · esc close");
  await press(run, DOWN);
  expect(run.display()).toContain("x remove · esc close");
  await release();
  await ended(1);
  await run.shows("finished", 3);
  await press(run, "\r");
  expect(await run.child.exited).toBe(0);
  expect(run.display()).toContain("› write the changelog\n\nsmall has seen 1: write the changelog");
});

test("x twice stops a running task, and again removes its record but not the session", async () => {
  await start("held", "stop me");
  await asked();
  const { session } = store().read(1)!;
  const run = await list(["b"]);
  await press(run, "x");
  expect(run.display()).toContain("press x again to stop");
  expect(store().read(1)?.end).toBeUndefined();
  await press(run, "x");
  await run.shows("x remove");
  expect(store().read(1)?.end).toMatchObject({ kind: "stopped" });
  await press(run, "x", DOWN);
  expect(run.display()).not.toContain("press x again");
  await press(run, "x", "x");
  await run.shows("No tasks");
  expect(store().list()).toEqual([]);
  expect(await Bun.file(`${session}/main.jsonl`).exists()).toBe(true);
  await press(run, "\x1b");
  expect(await run.child.exited).toBe(0);
});

test("text from a record is cleaned before it is drawn", async () => {
  await start("report", "red\x1b[31m\x1b]0;owned\x07 title");
  await ended(1);
  const run = await list();
  expect(run.raw()).not.toContain("owned");
  expect(run.display()).toContain("red title");
  await press(run, "\x1b");
  await run.child.exited;
});

test("an ended task shows what it cost", async () => {
  using task = store().create({
    session: project().folder,
    folder: "/work",
    title: "paid",
    startedAt: 0,
    socket: "a.sock",
  });
  task.end({ kind: "finished", at: 0, figures: { cost: 0.12 } });
  const run = await list();
  expect(run.display()).toContain("/work · $0.12");
  await press(run, "\x1b");
  await run.child.exited;
});
