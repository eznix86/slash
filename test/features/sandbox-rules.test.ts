import { expect, setDefaultTimeout, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { folderName } from "~/sessions/folder.ts";
import { doing, useAgentTasks } from "~test/support/agent-tasks.ts";
import { canSandbox } from "~test/support/sandbox.ts";
import { startInTerminal } from "~test/support/terminal.ts";

setDefaultTimeout(30_000);
const { project, ran } = useAgentTasks();

const OUTSIDE = process.platform === "darwin" ? "/Users/Shared" : homedir();
const bash = (command: string): [string, object] => ["bash", { command }];

test.skipIf(!canSandbox)("the file of this folder counts, the file of another folder does not", async () => {
  await project().save({ sandbox: "on", asksBeforeRisky: false });
  const outside = await mkdtemp(join(OUTSIDE, "slash-sandbox-test-"));
  await using _outside = { [Symbol.asyncDispose]: () => rm(outside, { recursive: true, force: true }) };
  const [mine, other] = [join(outside, "mine"), join(outside, "other")];
  await Bun.write(join(mine, "keep"), "");
  await Bun.write(join(other, "keep"), "");
  const rules = (folder: string, write: string) =>
    Bun.write(join(project().home, folder, "sandbox.json"), JSON.stringify({ files: { write: [write] } }));
  await rules(folderName(project().folder), mine);
  await rules("another-folder", other);
  await ran([doing(bash(`echo hi > ${mine}/written; echo hi > ${other}/written`))]);
  expect(existsSync(join(mine, "written"))).toBe(true);
  expect(existsSync(join(other, "written"))).toBe(false);
});

test.skipIf(!canSandbox)("an a for the session allows the terminal outside the sandbox", async () => {
  await project().save({ sandbox: "on", asksBeforeRisky: false });
  await Bun.write(join(project().home, "sandbox.json"), JSON.stringify({ files: { hide: ["~/made-up"] } }));
  const terminal = (args: object): [string, object] => ["terminal", args];
  const calls = doing(
    terminal({ action: "open", command: "cat" }),
    terminal({ action: "type", id: "t1", text: "typed-line\n" }),
    terminal({ action: "type", id: "t1", text: "second-line\n" }),
  );
  const run = startInTerminal(project(), [calls], {});
  await run.shows("It runs outside the sandbox");
  await run.shows("y once");
  expect(run.display()).not.toContain("every project");
  run.type("a");
  await run.shows("second-line");
  run.type("\u0003\u0003");
  await run.child.exited;
});
