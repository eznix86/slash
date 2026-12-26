import { expect, setDefaultTimeout, test } from "bun:test";
import { join } from "node:path";
import { HELP, count, finished, openLine, project, release, start } from "~test/support/steering-run.ts";

setDefaultTimeout(8_000);

async function leftQueued(...texts: string[]) {
  const killed = start("held");
  await killed.shows("Thinking");
  for (const [index, text] of texts.entries()) await openLine(killed, `${text}\t`, index + 1);
  await killed.shows(`› ${texts.at(-1)} · queued`);
  killed.child.kill("SIGKILL");
  await killed.child.exited;
}

test("ctrl+c on a resumed run names the message that the killed process had queued", async () => {
  await leftQueued("kept");
  const run = start("held", ["next"]);
  await run.shows("Thinking");
  await run.shows("› kept · queued");
  run.type("\x03");
  expect(await finished(run, 130)).toContain("Not sent: kept");
});

test("a failing resumed run names the message that the killed process had queued", async () => {
  await leftQueued("kept");
  const run = start("doomed", ["next"]);
  await run.shows("Thinking");
  await release();
  expect(await finished(run)).toContain("Not sent: kept");
});

test("a resumed run that fails closes the open line and says so", async () => {
  await leftQueued("kept");
  const run = start("doomed", ["next"]);
  await run.shows("Thinking");
  await openLine(run, "half a tho");
  await release();
  await run.shows("The unfinished run failed");
  expect(await finished(run)).not.toContain(HELP);
});

test("after a failed resume gives text back, a slash still opens the line", async () => {
  await leftQueued("kept");
  const run = start("relapse", ["next"]);
  await run.shows("Thinking");
  await release();
  await run.shows("Not sent: kept");
  await run.shows("Running");
  run.type("/");
  await run.shows(HELP);
  run.type("\x1b");
  await Bun.write(join(project.folder, "go2"), "");
  await finished(run);
  expect(count(run.display(), "Not sent: kept")).toBe(1);
});
