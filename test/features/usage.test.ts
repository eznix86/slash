import { afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { until } from "~test/support/background.ts";
import { createProject, finished } from "~test/support/project.ts";
import { sessionOf } from "~test/support/made-conversation.ts";
import { startInTerminal } from "~test/support/terminal.ts";

setDefaultTimeout(30_000);
const ASKS = "Ask anything";

let project: Awaited<ReturnType<typeof createProject>>;
beforeEach(async () => {
  project = await createProject();
});
afterEach(() => {
  delete process.env.FAUX_PRICE;
  return project.remove();
});

const usageOf = async (args = ["usage"]) => (await project.run("report", args)).stdout;

test("usage and insight print the same plain report", async () => {
  await project.run("command", ["count"]);
  const { stdout, stderr, exitCode } = await project.run("report", ["usage"]);
  expect(stderr).toBe("");
  expect(exitCode).toBe(0);
  expect(stdout).toStartWith("Context · ");
  expect(stdout).toContain("parts estimated");
  expect(stdout).toContain("tool definitions");
  expect(stdout).toContain("\n  printf 'one\\ntwo\\n'");
  expect(stdout).not.toContain("\x1b");
  expect(await usageOf(["insight"])).toBe(stdout);
});

test("usage does not change the session and works while a run holds it", async () => {
  await project.run("report", ["earlier"]);
  const run = startInTerminal(project, ["-i"], { FAUX_SCRIPT: "held" });
  await run.shows(ASKS);
  run.type("go\r");
  await until(() => existsSync(join(project.folder, "requests")) || undefined);
  const log = Bun.file(join(await sessionOf(project), "main.jsonl"));
  const before = await log.text();
  expect(await usageOf()).toStartWith("Context · ");
  expect(await log.text()).toBe(before);
  await Bun.write(join(project.folder, "go"), "");
  await run.shows("small has seen 2: go");
  run.type("\x1b");
  expect(await run.child.exited).toBe(0);
});

test("the cost total is the cost on the last line of a run", async () => {
  process.env.FAUX_PRICE = "1.25";
  const { stderr } = await project.run("command", ["count"]);
  expect(stderr.trimEnd().split("\n").at(-1)).toContain("$2.50");
  const stdout = await usageOf();
  expect(stdout).toContain("Cost · $2.50\n  alpha/small     $2.50");
});

test("a session without cost has no cost section", async () => {
  await project.run("report", ["hello"]);
  expect(await usageOf()).not.toContain("Cost ·");
});

test("without a session, and without an answer, usage says so", async () => {
  const none = await project.run("report", ["usage"]);
  expect(none).toMatchObject({ stdout: "", stderr: "No sessions in this folder yet. Start one with / <prompt>.\n" });
  await project.run("fail", ["hello"]);
  const unanswered = await project.run("report", ["usage"]);
  expect(unanswered).toMatchObject({ stdout: "", stderr: "No answer yet in this session.\n" });
});

test("the global conversation has its own report", async () => {
  await project.run("report", ["g", "everywhere"]);
  expect(await usageOf(["g", "usage"])).toContain("you: everywhere");
});

test("other text after usage is a prompt", async () => {
  expect(await usageOf(["usage", "of", "this", "function"])).toContain("usage of this function");
});

test("/usage and /insight print the report in a chat, which goes on", async () => {
  await project.run("report", ["earlier"]);
  const run = startInTerminal(project, ["-i"], { FAUX_SCRIPT: "chat" });
  await run.shows(ASKS);
  for (const [index, message] of ["/usage", "/insight"].entries()) {
    run.type(`${message}\r`);
    await run.shows("Largest items", index + 1);
  }
  run.type("after\r");
  await run.shows("small has seen 2: after");
  run.type("\x1b");
  expect(await run.child.exited).toBe(0);
});

test("after a compaction only what is still in the context is counted", async () => {
  const compacting = [process.execPath, join(import.meta.dir, "..", "support", "compact-cli.ts")];
  const run = async (args: string[]) =>
    finished(
      Bun.spawn([...compacting, ...args], {
        cwd: project.folder,
        env: project.env("report"),
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
      }),
    );
  for (let turn = 1; turn <= 3; turn++) await run([`turn${turn} ${"text ".repeat(10_000)}`]);
  const before = (await run(["usage"])).stdout;
  expect((await run(["compact"])).stderr).toContain("Compacted");
  const after = (await run(["usage"])).stdout;
  expect(after).toContain("estimated, not measured yet");
  expect(after).toContain("summaries");
  expect(before).toContain("you: turn1");
  expect(after).not.toContain("you: turn1");
});
