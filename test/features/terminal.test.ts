import { afterEach, beforeEach, expect, test } from "bun:test";
import { createProject, modelCalled } from "~test/support/project.ts";
import { startInTerminal } from "~test/support/terminal.ts";

let project: Awaited<ReturnType<typeof createProject>>;
beforeEach(async () => {
  project = await createProject();
});
afterEach(() => project.remove());

test("on a terminal, no words at all print the help", async () => {
  const run = startInTerminal(project, []);
  expect(await run.child.exited).toBe(0);
  expect(run.screen()).toMatch(/███████████\r?\n[\s\S]*Usage: \/ \[options\] <prompt>/);
  expect(run.screen()).toContain("providers, provider, p");
});

test("Ctrl+C while the spinner is thinking exits 130", async () => {
  const run = startInTerminal(project, ["wait"], { FAUX_SCRIPT: "hang" });
  await modelCalled(project);
  await run.shows("Thinking");
  run.type("\x03");
  expect(await run.child.exited).toBe(130);
  expect(run.screen()).toContain("✗ Interrupted");
}, 20_000);

test("an answer that arrives in one block still flows onto the screen", async () => {
  const run = startInTerminal(project, ["go"], { FAUX_SCRIPT: "block" });
  expect(await run.child.exited).toBe(0);
  const visible = run
    .raw()
    .split("\x1b[?2026h")
    .filter((frame) => frame.includes("sentence"));
  expect(visible.length).toBeGreaterThan(20);
  expect(run.screen()).toContain("number 89");
}, 20_000);

test("Ctrl+C while a finished answer still flows out exits 130", async () => {
  const run = startInTerminal(project, ["go"], { FAUX_SCRIPT: "block" });
  await run.shows("sentence");
  expect(run.screen()).not.toContain("number 89");
  run.type("\x03");
  expect(await run.child.exited).toBe(130);
  expect(run.screen()).toContain("✗ Interrupted");
}, 20_000);
