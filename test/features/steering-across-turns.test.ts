import { expect, setDefaultTimeout, test } from "bun:test";
import { HELP, count, finished, openLine, release, start } from "~test/support/steering-run.ts";

setDefaultTimeout(20_000);

test("in a chat, a follow-up is answered before the next prompt", async () => {
  const run = start("held", ["-i", "go"]);
  await run.shows("Thinking");
  await openLine(run, "and then\t");
  await run.shows("› and then · queued");
  await release();
  await run.shows("Ask anything");
  run.type("\r");
  const screen = await finished(run);
  expect(screen).toMatch(
    /› go\n\nsmall has seen 1: go\n\n› and then\n\nsmall has seen 2: and then\n\n\S+ · \d+ MB · \d+% CPU/,
  );
  expect(count(screen, "and then")).toBe(2);
});

test("in a chat, a stopped answer gives the messages back to the next prompt", async () => {
  const run = start("held", ["-i", "go"]);
  await run.shows("Thinking");
  await openLine(run, "first\r");
  await openLine(run, "second\t", 2);
  await run.shows("› second · queued");
  await openLine(run, "draft", 3);
  run.type("\x03");
  await run.shows("Not sent: first\r\nNot sent: second");
  await run.shows("✗ Interrupted");
  await run.shows("› first");
  await release();
  run.type("\r");
  await run.shows("small has seen 2: first");
  await run.shows("% CPU");
  run.type("\x1b");
  expect(await finished(run)).toContain("› first\n  second\n  draft");
});

test("in a chat, a slash after typed text is a character, and typed text waits for the prompt", async () => {
  const run = start("held", ["-i", "go"]);
  await run.shows("Thinking");
  run.type("see ");
  await Bun.sleep(100);
  run.type("/");
  await Bun.sleep(100);
  run.type("tmp");
  expect(run.screen()).not.toContain(HELP);
  await release();
  await run.shows("see /tmp");
  run.type("\x1b");
  await finished(run);
});

test("the steer hint shows with the first answer of a process only", async () => {
  const run = start("held", ["-i", "go"]);
  await run.shows("· / steer");
  await release();
  await run.shows("Ask anything");
  const before = run.screen().length;
  run.type("again\r");
  await run.shows("small has seen 2: again");
  await run.shows("Ask anything", 2);
  expect(run.screen().slice(before)).not.toContain("/ steer");
  run.type("\r");
  await finished(run);
});

test("a queued message of a killed process is taken by the resumed run, which can be steered", async () => {
  const killed = start("held");
  await killed.shows("Thinking");
  await openLine(killed, "kept\t");
  await killed.shows("› kept · queued");
  killed.child.kill("SIGKILL");
  await killed.child.exited;

  const run = start("held", ["next"]);
  await run.shows("Thinking");
  await openLine(run, "also\r");
  await run.shows("› also · queued");
  await release();
  const screen = await finished(run);
  expect(screen).toMatch(
    /Resuming the unfinished run[\s\S]*small has seen 1: go\n\n› kept\n› also\n\nsmall has seen 3: also\n/,
  );
  expect(screen).not.toContain("queued");
  expect(screen).toContain(": next");
});
