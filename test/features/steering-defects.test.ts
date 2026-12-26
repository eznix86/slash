import { expect, setDefaultTimeout, test } from "bun:test";
import { HELP, fauxCli, finished, openLine, project, release, start } from "~test/support/steering-run.ts";
import { startInTerminal } from "~test/support/terminal.ts";

setDefaultTimeout(8_000);

test("unsent texts are printed in full, one per line", async () => {
  const first = `${"alpha ".repeat(40)}end1`;
  const second = `${"bravo ".repeat(40)}end2`;
  const run = start("held");
  await run.shows("Thinking");
  await openLine(run, `${first}\r`);
  await openLine(run, `${second}\t`, 2);
  await run.shows("end2");
  await Bun.sleep(100);
  run.type("\x03");
  await finished(run, 130);
  const printed = run.screen().slice(run.screen().lastIndexOf("Not sent:"));
  expect(run.screen()).toContain(`Not sent: ${first}\r\nNot sent: ${second}\r\n`);
  expect(printed).not.toContain("...");
});

test("a slowly echoed piped answer stays whole under the steering line", async () => {
  const slowly = `perl -MTime::HiRes=time -ne '$| = 1; $end = time + 0.05; 1 while time < $end; print'`;
  const command = ["sh", "-c", `"${process.execPath}" "${fauxCli}" go | ${slowly}`];
  const run = startInTerminal({ ...project, command }, [], { FAUX_SCRIPT: "held" });
  await run.shows("Thinking");
  await openLine(run, "one more");
  await release();
  await run.shows("small has seen 1: go");
  await Bun.sleep(600);
  expect(run.display()).toMatch(new RegExp(`small has seen 1: go\\n\\n› one more ?\\n${HELP}$`));
  run.type("\r");
  expect(await finished(run)).toContain("small has seen 2: one more");
});

test.each([
  ["SIGTERM", ""],
  ["ctrl+\\", "\x1c"],
])("%s takes the open line and the queued rows off the screen", async (_name, key) => {
  const run = start("held");
  await run.shows("Thinking");
  await openLine(run, "waiting\t");
  await openLine(run, "half typed", 2);
  await run.shows("half typed");
  if (key) run.type(key);
  else run.child.kill("SIGTERM");
  await run.child.exited;
  expect(run.child.signalCode).toBe(key ? "SIGQUIT" : "SIGTERM");
  expect(run.display()).not.toContain("half typed");
  expect(run.display()).not.toContain("queued");
  expect(run.display()).not.toContain(HELP);
});
