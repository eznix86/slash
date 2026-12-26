import { afterEach, beforeEach, expect, test } from "bun:test";
import { createProject } from "~test/support/project.ts";
import { startInTerminal } from "~test/support/terminal.ts";

let project: Awaited<ReturnType<typeof createProject>>;
beforeEach(async () => {
  project = await createProject();
});
afterEach(() => project.remove());

test("the first line names the folder under home with ~, and the model of this run", async () => {
  const run = startInTerminal(project, ["--model", "big", "hello"], { HOME: project.root });
  expect(await run.child.exited).toBe(0);
  expect(run.screen()).toContain("/ in ~/project · alpha/big");
});

test("on plain stderr the first line is the same text", async () => {
  const { stderr } = await project.run("report", ["hello"]);
  expect(stderr.split("\n")[0]).toBe(`/ in ${project.folder} · alpha/small`);
});

test("after a model choice, the first line names the chosen model", async () => {
  await Bun.write(`${project.home}/auth.json`, JSON.stringify({ beta: { type: "api_key", key: "k" } }));
  const run = startInTerminal(project, ["hello"]);
  await run.shows("Choose the default model");
  expect(run.screen()).not.toContain("/ in ");
  run.type("\r");
  expect(await run.child.exited).toBe(0);
  expect(run.screen()).toContain("· beta/shared");
});
