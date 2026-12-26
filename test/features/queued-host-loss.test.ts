import { expect, setDefaultTimeout, test } from "bun:test";
import { hostPids, shown, useProjects } from "~test/support/open-task.ts";
import { startInTerminal } from "~test/support/terminal.ts";

setDefaultTimeout(30_000);
const newProject = useProjects();

test("a killed host names the message that was still queued", async () => {
  const project = await newProject();
  const run = startInTerminal(project, ["go"], { FAUX_SCRIPT: "held" });
  await run.shows("Thinking");
  run.type("/");
  await run.shows("enter send");
  run.type("later\t");
  await shown(run, "› later · queued");

  process.kill(hostPids(project)[0]!, "SIGKILL");

  expect(await run.child.exited).toBe(1);
  expect(run.display()).toContain("Not sent: later");
});
