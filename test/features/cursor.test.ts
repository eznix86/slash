import { afterEach, beforeEach, expect, test } from "bun:test";
import { createProject } from "~test/support/project.ts";
import { startInTerminal } from "~test/support/terminal.ts";

let project: Awaited<ReturnType<typeof createProject>>;
beforeEach(async () => {
  project = await createProject();
});
afterEach(() => project.remove());

function cursorIsBack(raw: string) {
  expect(raw).toContain("\x1b[?25l");
  expect(raw.lastIndexOf("\x1b[?25h")).toBeGreaterThan(raw.lastIndexOf("\x1b[?25l"));
}

test("the cursor is visible again after a successful run", async () => {
  const run = startInTerminal(project, ["hello"]);
  expect(await run.child.exited).toBe(0);
  cursorIsBack(run.raw());
});

test("the cursor is visible again after a failed run", async () => {
  const run = startInTerminal(project, ["go"], { FAUX_SCRIPT: "fail" });
  expect(await run.child.exited).toBe(1);
  cursorIsBack(run.raw());
});

test("the cursor is visible again after Ctrl+C", async () => {
  const run = startInTerminal(project, ["wait"], { FAUX_SCRIPT: "hang" });
  await run.shows("Thinking");
  run.type("\x03");
  expect(await run.child.exited).toBe(130);
  cursorIsBack(run.raw());
});

test("the cursor is visible again after SIGTERM", async () => {
  const run = startInTerminal(project, ["wait"], { FAUX_SCRIPT: "hang" });
  await run.shows("Thinking");
  run.child.kill("SIGTERM");
  await run.child.exited;
  expect(run.child.signalCode).toBe("SIGTERM");
  cursorIsBack(run.raw());
});

test("on a terminal the answer is rendered Markdown, and NO_COLOR drops the colors", async () => {
  const colored = startInTerminal(project, ["say **hi**"]);
  await colored.child.exited;
  expect(colored.screen()).toContain("say hi");
  expect(colored.raw()).toContain("\x1b[1mhi");
  expect(colored.raw()).toContain("\x1b[38;5;");

  const plain = startInTerminal(project, ["--new", "say **hi**"], { NO_COLOR: "1" });
  await plain.child.exited;
  expect(plain.screen()).toContain("say **hi**".replaceAll("*", ""));
  expect(plain.raw()).not.toContain("\x1b[1mhi");
  expect(plain.raw()).not.toContain("\x1b[38;5;");
});

test("a successful run ends with its measurements and no Done, a failed one with its error alone", async () => {
  const succeeded = await project.run("report", ["hello"]);
  expect(succeeded.stderr.trimEnd().split("\n").at(-1)).toMatch(
    /^(\d+ms|\d+\.\ds) · \d+ MB · \d+% CPU · small · \d+K?\/128K$/,
  );
  expect(succeeded.stderr).not.toContain("Done");

  const failed = await project.run("fail", ["--new", "go"]);
  expect(failed.stderr).not.toContain("% CPU");
});

test("piped stdout stays the raw Markdown, also when stderr is a terminal", async () => {
  const markdown = "say **hi**\n\n- `x`";
  const { stdout } = await project.run("report", [markdown]);
  expect(stdout).toBe(`small has seen 1: ${markdown}\n`);
});
