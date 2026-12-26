import { expect, setDefaultTimeout, test } from "bun:test";
import { join } from "node:path";
import { isHeld } from "~/support/lock.ts";
import { asked, background, ended, openFirst, release, shown, store, useProjects } from "~test/support/open-task.ts";

setDefaultTimeout(20_000);
const newProject = useProjects();

test("an opened task takes its thinking level from its run, and the run holds its socket", async () => {
  const project = await newProject();
  await background(project, "held", { FAUX_THINKING: "1" });
  await asked(project);
  const tasks = store(project);
  expect(isHeld(`${tasks.socketPath(tasks.read(1)!.socket)}.lock`)).toBe(true);
  await Bun.write(join(project.home, "settings.json"), JSON.stringify({ thinking: { "alpha/small": "high" } }));
  const run = await openFirst(project);
  await shown(run, "› go");
  run.type("\x14");
  await shown(run, /thinking (low|medium|high|xhigh|off|minimal|max)/);
  expect(run.display()).toContain("thinking minimal");
  await release(project);
  await run.shows("Ask anything");
  run.type("\x1b");
  await ended(project);
});
