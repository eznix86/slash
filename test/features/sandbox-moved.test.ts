import { setDefaultTimeout, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { until } from "~test/support/background.ts";
import { canSandbox } from "~test/support/sandbox.ts";
import { fauxCli, finished, openLine, project, release } from "~test/support/steering-run.ts";
import { startInTerminal } from "~test/support/terminal.ts";

setDefaultTimeout(30_000);

const OUTSIDE = process.platform === "darwin" ? "/Users/Shared" : homedir();

test.skipIf(!canSandbox)("a command that moved to the background still shows its question", async () => {
  await project.save({ sandbox: "on", asksBeforeRisky: false });
  const folder = await mkdtemp(join(OUTSIDE, "slash-sandbox-test-"));
  await using _outside = { [Symbol.asyncDispose]: () => rm(folder, { recursive: true, force: true }) };
  const file = join(folder, "written");
  const command = `echo $$ >> pids; while [ ! -f go ] && [ $SECONDS -lt 40 ]; do sleep 0.02; done; echo hi > ${file}`;
  const env = { FAUX_SCRIPT: "moving", MOVING_ROUNDS: JSON.stringify([[["bash", { command }]]]) };
  const run = startInTerminal({ ...project, command: [process.execPath, fauxCli] }, ["go"], env);
  await until(() => existsSync(join(project.folder, "pids")) || undefined);
  await openLine(run, "be brief\r\r");
  await run.shows("now runs in the background as command 1");
  await release();
  await run.shows("asked by a background command");
  await run.shows("y once");
  run.type("y");
  await until(() => existsSync(file) || undefined);
  await finished(run);
});
