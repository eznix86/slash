import { expect, setDefaultTimeout, test } from "bun:test";
import { allGone, atThePrompt, heard, lingering, shown, started } from "~test/support/bang.ts";
import { count, finished, project, release, start } from "~test/support/steering-run.ts";

setDefaultTimeout(30_000);

const SHELL_HELP = "enter run · esc close";

async function type(run: ReturnType<typeof start>, line: string, times = 1) {
  run.type("!");
  await run.shows(SHELL_HELP, times);
  run.type(`${line}\r`);
}

test("! during a run shows the end of the output, ctrl+o shows all, and the agent hears at its next step", async () => {
  const run = start("step");
  await run.shows("Running");
  await type(run, "seq 101 108");
  await shown(run, "● You ran seq 101 108 · exit 0\n… 5 lines more\n│ 106\n│ 107\n│ 108");
  run.type("\x0f");
  await shown(run, "│ 101\n│ 102");
  run.type("\x0f");
  await release();
  const screen = await finished(run);
  expect(count(screen, "● You ran seq")).toBe(1);
  expect(screen).toContain("has seen 2: [A message from the program");
  expect(screen).not.toContain("· queued");
});

test("/ and then !command runs it too, listed while it runs", async () => {
  const run = start("held");
  await run.shows("Thinking");
  run.type("/");
  await run.shows("esc close");
  run.type("!while [ ! -f go ] && [ $SECONDS -lt 20 ]; do sleep 0.05; done; echo late-result\r");
  await run.shows("· running");
  await release();
  const screen = await finished(run);
  expect(screen).toContain("● You ran while");
  expect(screen).toContain("Last lines of its output: late-result");
});

test("a single run waits for the command after its answer, and then answers the result", async () => {
  const run = start("step");
  await run.shows("Running");
  await type(run, "while [ ! -f go2 ] && [ $SECONDS -lt 20 ]; do sleep 0.05; done; echo late-result");
  await release();
  await run.shows("Waiting for your command");
  expect(run.child.exitCode).toBeNull();
  await Bun.write(`${project.folder}/go2`, "");
  const screen = await finished(run);
  expect(screen).toContain("Last lines of its output: late-result");
});

test("ctrl+c stops the run and the commands, and the agent hears of them later", async () => {
  const run = start("step");
  await run.shows("Running");
  await type(run, lingering("pids"));
  const pids = await started("pids");
  run.type("\x03\x03");
  const screen = await finished(run, 130);
  expect(screen).toContain("· stopped");
  await allGone(pids);
  expect((await heard()).join("\n")).toContain("It was stopped by the user after");
});

test("ctrl+b waits until your command has ended", async () => {
  const run = start("step");
  await run.shows("Running");
  await type(run, lingering("pids"));
  await started("pids");
  run.type("\x02");
  await run.shows("Ctrl+B waits until your command has ended");
  expect(run.child.exitCode).toBeNull();
  run.type("\x03\x03");
  await finished(run, 130);
});

test("at most five of your commands run at once", async () => {
  const run = start("step");
  await run.shows("Running");
  for (const at of [1, 2, 3, 4, 5, 6]) await type(run, `sleep 20; echo ${at}`, at);
  await run.shows("5 commands of yours already run. Not started: ! sleep 20; echo 6");
  run.type("\x03\x03");
  const screen = await finished(run, 130);
  expect(count(screen, "· stopped")).toBe(5);
});

test("in a chat the answer to a late result comes by itself", async () => {
  const run = start("step", ["-i", "go"]);
  await run.shows("Running");
  await type(run, "while [ ! -f go2 ] && [ $SECONDS -lt 20 ]; do sleep 0.05; done; echo late-result");
  await release();
  await run.shows("Waiting for your command");
  await Bun.write(`${project.folder}/go2`, "");
  await run.shows("late-result", 2);
  await atThePrompt(run, 1);
  run.type("\x04");
  await finished(run);
});

test("a closed terminal leaves no process of a command beside the run", async () => {
  const run = start("step");
  await run.shows("Running");
  await type(run, lingering("pids"));
  const pids = await started("pids");
  run.child.kill("SIGHUP");
  await run.child.exited;
  await allGone(pids);
});
