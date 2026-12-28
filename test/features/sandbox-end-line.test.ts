import { expect, setDefaultTimeout, test } from "bun:test";
import { join } from "node:path";
import { folderName } from "~/sessions/folder.ts";
import { doing, useAgentTasks } from "~test/support/agent-tasks.ts";
import { until } from "~test/support/background.ts";
import { hostsOver, openFirst, release, shown, store } from "~test/support/open-task.ts";
import { canSandbox } from "~test/support/sandbox.ts";
import { startInTerminal } from "~test/support/terminal.ts";

setDefaultTimeout(30_000);
const { project, ran } = useAgentTasks();

const connect = (host: string): [string, object] => ["bash", { command: `curl -sS -m 20 http://${host}/; echo on` }];
const blockedTwice = doing(connect("one.invalid"), connect("two.invalid"));
const turnedOn = () => project().save({ sandbox: "on", asksBeforeRisky: false, notifications: false });
const entries = () => Bun.file(join(project().home, folderName(project().folder), "blocked.json")).json();

test.skipIf(!canSandbox)("a single run ends with the line, only when something new is on the list", async () => {
  await turnedOn();
  const first = await ran([blockedTwice]);
  expect(first.stderr).toContain("2 blocked by the sandbox · / blocked");
  expect(first.stdout).not.toContain("blocked by the sandbox");
  expect(await entries()).toHaveLength(2);
  expect((await ran([blockedTwice])).stderr).not.toContain("blocked by the sandbox");
});

test.skipIf(!canSandbox)("a job that is blocked twice goes on, and says so with its end notice", async () => {
  await turnedOn();
  expect((await ran(["-b", blockedTwice])).exitCode).toBe(0);
  await until(() => store(project()).read(1)?.end);
  await hostsOver(project());
  expect(store(project()).read(1)!.end).toMatchObject({ kind: "finished", figures: { blocked: 2 } });
  expect(await entries()).toMatchObject([{ task: 1 }, { task: 1 }]);
  const run = startInTerminal(project(), ["help"]);
  await run.child.exited;
  expect(run.display()).toContain("2 blocked by the sandbox · / blocked");
});

test.skipIf(!canSandbox)("in a chat, down selects the line, enter opens it, and typing goes back", async () => {
  await turnedOn();
  const run = startInTerminal(project(), ["-i", doing(connect("one.invalid"))]);
  await run.shows("y once");
  await Bun.sleep(800);
  run.type("n");
  await Bun.sleep(200);
  run.type("\r");
  await run.shows("1 blocked by the sandbox · /blocked");
  await run.shows("Ask anything");
  run.type("\x1b[B");
  await run.shows("› 1 blocked by the sandbox · /blocked · enter opens");
  run.type("z");
  await run.shows("› z");
  run.type("\x7f\x1b[B");
  await Bun.sleep(200);
  run.type("\r");
  await run.shows("x forget");
  run.type("\x1b");
  await Bun.sleep(200);
  run.type("\x1b");
  await run.child.exited;
});

test.skipIf(!canSandbox)("a job that a person has open asks, and the question stays when they leave", async () => {
  await turnedOn();
  const waiting = "while [ ! -e go ]; do sleep 0.05; done; curl -sS -m 20 http://one.invalid/; echo on";
  const started = startInTerminal(project(), ["-b", doing(["bash", { command: waiting }])]);
  expect(await started.child.exited).toBe(0);
  const run = await openFirst(project());
  await Bun.sleep(500);
  await release(project());
  await shown(run, "y once");
  run.child.kill("SIGKILL");
  await run.child.exited;
  await Bun.sleep(1000);
  expect(store(project()).read(1)!.end).toBeUndefined();
  expect(await Bun.file(join(project().home, folderName(project().folder), "blocked.json")).exists()).toBe(false);
});
