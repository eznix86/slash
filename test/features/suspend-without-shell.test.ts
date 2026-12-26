import { afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import { createProject } from "~test/support/project.ts";
import { startInTerminal } from "~test/support/terminal.ts";

setDefaultTimeout(10_000);

let project: Awaited<ReturnType<typeof createProject>>;
let run: ReturnType<typeof startInTerminal> | undefined;
beforeEach(async () => {
  project = await createProject();
});
afterEach(async () => {
  run?.child.kill("SIGKILL");
  await project.remove();
});

test("ctrl+z at a prompt with no job-control shell above leaves the prompt working", async () => {
  run = startInTerminal(project, ["-i"], { FAUX_SCRIPT: "chat", JOB_CONTROL: "off" });
  await run.shows("Ask anything");
  run.type("half\x1a");
  await Bun.sleep(600);
  run.type(" way\r");
  await run.shows("small has seen 1: half way");
  await run.shows("Ask anything", 2);
  run.type("\x04");
  expect(await run.child.exited).toBe(0);
});
