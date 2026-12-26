import { expect, setDefaultTimeout, test } from "bun:test";
import { doing, useAgentTasks } from "~test/support/agent-tasks.ts";
import { isAlive } from "~test/support/background.ts";
import { hostPids } from "~test/support/open-task.ts";
import { startInTerminal } from "~test/support/terminal.ts";

setDefaultTimeout(20_000);
const { project, ran } = useAgentTasks();

const ASKED = "This answer has cost $1.50. Go on?";
const PRICE = { FAUX_PRICE: "1.5" };
const steps = doing(["bash", { command: "echo step" }]);

const limited = async (dollars: string) => {
  await ran(["settings", "cost-limit", dollars]);
};

const start = () => startInTerminal(project(), [steps], PRICE);

test("y goes on up to the double of the limit", async () => {
  await limited("1");
  const run = start();
  await run.shows(ASKED);
  await run.shows("y go on");
  expect(run.display()).toContain("y go on, up to $2.00 · n stop");
  run.type("y");
  expect(await run.child.exited).toBe(0);
  expect(run.display()).toContain("● Ran echo step ✓\n\nstep");
});

test("n stops the run as Ctrl+C does", async () => {
  await limited("1");
  const run = start();
  await run.shows(ASKED);
  await run.shows("y go on");
  run.type("n");
  expect(await run.child.exited).toBe(130);
});

test("without a terminal the run stops with an error and exit code 1", async () => {
  await limited("1");
  const { stderr, exitCode } = await ran([steps], PRICE);
  expect(exitCode).toBe(1);
  expect(stderr).toContain("Run failed (cost limit): this answer has cost $1.50, over the limit of $1.00.");
});

test("an answer under the limit and a model without prices are never asked", async () => {
  await limited("10");
  expect((await ran([steps], PRICE)).exitCode).toBe(0);
  await limited("0.01");
  expect((await ran([steps])).exitCode).toBe(0);
});

test("the next answer of the same session counts from zero", async () => {
  await limited("2");
  expect((await ran([steps], PRICE)).exitCode).toBe(0);
  expect((await ran([steps], PRICE)).exitCode).toBe(0);
});

test("the setting is shown as an amount or off, and a wrong value is refused", async () => {
  expect((await ran(["settings", "cost-limit", "2"])).stderr).toContain("cost-limit: $2.00");
  expect((await ran(["settings", "cost-limit", "off"])).stderr).toContain("cost-limit: off");
  expect((await ran(["settings", "cost-limit", "lots"])).stderr).toContain("is an amount in dollars");
});

test("no model request of a subagent starts over the limit either", async () => {
  await limited("1");
  const run = startInTerminal(project(), [doing(["agent", { kind: "explore", title: "look", task: "look" }])], PRICE);
  await run.shows(ASKED);
  expect(run.display()).toContain("look · Thinking");
  await run.shows("y go on");
  run.type("n");
  expect(await run.child.exited).toBe(130);
});

test("a cost question survives the death of the process, and the run goes on after y", async () => {
  await limited("1");
  const run = start();
  await run.shows(ASKED);
  for (const pid of hostPids(project())) if (isAlive(pid)) process.kill(pid, "SIGKILL");
  await run.child.exited;
  const resumed = startInTerminal(project(), ["and now"], PRICE);
  await resumed.shows("Go on?");
  await resumed.shows("y go on");
  resumed.type("y");
  expect(await resumed.child.exited).toBe(0);
  expect(resumed.display()).toContain("small heard");
});
