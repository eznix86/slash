import { expect, setDefaultTimeout, test } from "bun:test";
import { until } from "~test/support/background.ts";
import { join } from "node:path";
import { startInTerminal } from "~test/support/terminal.ts";
import { HELP, count, finished, openLine, project, release, start, fauxCli } from "~test/support/steering-run.ts";

setDefaultTimeout(20_000);

test("a slash opens a line under the run, without the slash, with its help", async () => {
  const run = start("held");
  await run.shows("Thinking");
  await openLine(run, "look here");
  await run.shows("look here");
  expect(run.display()).toMatch(new RegExp(`Thinking[^\\n]*\\n› look here ?\\n${HELP}$`));
  run.type("\x1b");
  await Bun.sleep(100);
  await release();
  const screen = await finished(run);
  expect(screen).not.toContain("look here");
  expect(screen).not.toContain(HELP);
  expect(screen).toContain("small has seen 1: go");
});

test("Enter steers: queued until the agent takes it at its next step, then printed once where it belongs", async () => {
  const run = start("step");
  await run.shows("Running");
  await openLine(run, "be brief\r");
  await run.shows("› be brief · queued");
  expect(run.display()).not.toContain(HELP);
  await release();
  const screen = await finished(run);
  expect(count(screen, "be brief")).toBe(2);
  expect(screen).not.toContain("queued");
  expect(screen).toMatch(/● Ran while [^\n]*\n\n› be brief\n\nsmall has seen 2: be brief\n\n\S+ · /);
});

test("Tab sends a follow-up: the run stays open for its answer, and piped stdout holds both answers", async () => {
  const command = ["sh", "-c", `"${process.execPath}" "${fauxCli}" go > answers.txt`];
  const run = startInTerminal({ ...project, command }, [], { FAUX_SCRIPT: "step" });
  await run.shows("Running");
  await openLine(run, "after\t");
  await run.shows("› after · queued");
  await openLine(run, "now\r", 2);
  await run.shows("› now · queued");
  await release();
  const screen = await finished(run);
  expect(screen).toMatch(/› now\n[\s\S]*› after\n/);
  expect(screen).not.toContain("queued");
  expect(await Bun.file(join(project.folder, "answers.txt")).text()).toBe(
    "small has seen 2: now\nsmall has seen 3: after\n",
  );
});

test("an empty line sends nothing", async () => {
  const run = start("held");
  await run.shows("Thinking");
  await openLine(run, "   \r");
  await openLine(run, "\t", 2);
  await release();
  const screen = await finished(run);
  expect(screen).not.toContain("›");
  expect(count(screen, "small has seen")).toBe(1);
});

test("a line still open when the answer ends keeps the run, and Enter starts one more round", async () => {
  const run = start("held");
  await run.shows("Thinking");
  await openLine(run, "one more");
  await release();
  await run.shows("small has seen 1: go");
  await Bun.sleep(300);
  expect(run.child.exitCode).toBeNull();
  expect(run.display()).toMatch(new RegExp(`small has seen 1: go\\n\\n› one more ?\\n${HELP}$`));
  run.type("\r");
  const screen = await finished(run);
  expect(screen).toMatch(/small has seen 1: go\n\n› one more\n\nsmall has seen 2: one more\n\n\S+ · /);
});

test("the line stays under an answer while it streams, and nothing is printed twice", async () => {
  const run = start("flowing");
  await run.shows("token40 ");
  await openLine(run, "stop early");
  await run.shows("token600 ");
  expect(run.display()).toMatch(new RegExp(`› stop early ?\\n${HELP}$`));
  run.type("\r");
  const screen = await finished(run);
  for (const token of ["token0 ", "token300 ", "token600 "]) expect(count(screen, token)).toBe(1);
  expect(count(screen, "› stop early")).toBe(1);
  expect(screen).toContain("small has seen 2: stop early");
});

test("Ctrl+C with the line open stops the run and names what was not taken", async () => {
  const run = start("held");
  await run.shows("Thinking");
  await openLine(run, "first\r");
  await openLine(run, "second\t", 2);
  await run.shows("› second · queued");
  await openLine(run, "draft", 3);
  run.type("\x03");
  const screen = await finished(run, 130);
  expect(screen).toContain("Not sent: first\nNot sent: second");
  expect(screen).not.toContain("queued");
  expect(screen).not.toContain("draft");
  expect(screen).not.toContain("% CPU");
  expect(await Bun.file(join(project.folder, "requests")).text()).toBe("asked\n");
});

test("a failed run names what was not taken, and sends nothing of it", async () => {
  const run = start("doomed");
  await run.shows("Thinking");
  await openLine(run, "too late\t");
  await run.shows("› too late · queued");
  await release();
  const screen = await finished(run, 1);
  expect(screen).toContain("Not sent: too late");
  expect(screen).toContain("Run failed");
  expect(screen).not.toContain("% CPU");
  const again = await project.run("report", ["next"]);
  expect(again.stdout).toBe("small has seen 2: next\n");
});

test("the line takes editing keys and a paste with line breaks, and ctrl+o works meanwhile", async () => {
  const run = start("step");
  await run.shows("Running");
  await openLine(run, "helo\x1b[Dl\x1b[F world wrong\x17");
  run.type("\x1b[200~\r\n/second line\x1b[201~");
  await run.shows("/second line");
  run.type("\x0f");
  await run.shows("↑↓ scroll · esc back");
  run.type("\x0f");
  await until(() => !run.display().startsWith("Details") || undefined);
  expect(run.display()).toContain("› hello world\n  /second line");
  run.type("\r");
  await release();
  expect(await finished(run)).toContain("\n\n› hello world\n  /second line\n\n");
});

test("a pasted path does not open the line", async () => {
  const run = start("held");
  await run.shows("Thinking");
  run.type("\x1b[200~/etc/hosts\x1b[201~");
  await Bun.sleep(200);
  expect(run.screen()).not.toContain(HELP);
  await release();
  await finished(run);
});

test("a long text in a small and narrowed window keeps the end of the line in view", async () => {
  const run = start("held");
  await run.shows("Thinking");
  await openLine(run);
  run.child.terminal!.resize(40, 6);
  await Bun.sleep(200);
  const words = Array.from({ length: 60 }, (_, index) => `w${index}`).join(" ");
  run.type(`${words} end`);
  await run.shows(" end");
  run.type("\r");
  await run.shows("queued");
  await release();
  expect(await finished(run)).toContain("small has seen 2:");
});
