import { expect, setDefaultTimeout, test } from "bun:test";
import { comparable, hostPids, useProjects } from "~test/support/open-task.ts";
import { startInTerminal } from "~test/support/terminal.ts";

setDefaultTimeout(20_000);
const newProject = useProjects();

async function screenOf(script: string, columns: number, env: Record<string, string>) {
  const project = await newProject();
  const size = { columns, rows: 60 };
  const run = startInTerminal(project, ["go"], { ...env, FAUX_SCRIPT: script }, size);
  const exitCode = await run.child.exited;
  return {
    exitCode,
    screen: comparable(project, run.display()).replace(/^\d\S* · \d+ MB.*(?:\n.+)*/gm, "<figures>"),
    hosts: hostPids(project).length,
  };
}

test.each([
  ["group", 40],
  ["group", 80],
  ["group", 120],
  ["fail", 80],
])("the screen of a %s run at %i columns is the same with and without the host", async (script, columns) => {
  const here = await screenOf(script, columns, { JOB_CONTROL: "off" });
  const hosted = await screenOf(script, columns, {});
  expect([here.hosts, hosted.hosts]).toEqual([0, 1]);
  expect(hosted.screen).toBe(here.screen);
  expect(hosted.exitCode).toBe(here.exitCode);
});
