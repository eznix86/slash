import { afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import { createProject } from "~test/support/project.ts";
import { startInTerminal } from "~test/support/terminal.ts";

setDefaultTimeout(20_000);

let project: Awaited<ReturnType<typeof createProject>>;
beforeEach(async () => {
  project = await createProject();
});
afterEach(() => project.remove());

test("ctrl+c while a chat resumes puts the given message back at the next prompt", async () => {
  const killed = startInTerminal(project, ["count"], { FAUX_SCRIPT: "slow" });
  await killed.shows("token20 ");
  killed.child.kill("SIGKILL");
  await killed.child.exited;

  const run = startInTerminal(project, ["-i", "fix the tests"], { FAUX_SCRIPT: "chat" });
  await run.shows("Retrying");
  run.type("\x03");
  await run.shows("fix the tests");
  run.type("\r");
  await run.shows("small has seen 2: fix the tests");
  await run.shows("% CPU");
  await run.shows("Ask anything");
  run.type("\r");
  expect(await run.child.exited).toBe(0);
});
