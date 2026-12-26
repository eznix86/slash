import { afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { mkdtemp, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { zoneOfTheMac } from "~/support/zone.ts";
import { until } from "~test/support/background.ts";
import { calls, createJobsProject, endStarted, type Project } from "~test/support/jobs.ts";
import { shown } from "~test/support/open-task.ts";
import { startInTerminal } from "~test/support/terminal.ts";

setDefaultTimeout(30_000);

let project: Project;
beforeEach(async () => (project = await createJobsProject()));
afterEach(async () => {
  endStarted(project);
  await project.remove();
});

const written = (path: string) => (existsSync(path) ? readFileSync(path, "utf8").trim() : "");

async function chatWhoseZoneIs(given: string | undefined) {
  const clock = join(project.folder, "clock");
  await Bun.write(`${clock}-zone`, "Asia/Tokyo");
  const env = { CLOCK_FILE: clock, JOB_CONTROL: "off", ...calls(["bash", { command: 'echo "${TZ-none}" > zone' }]) };
  const run = startInTerminal(project, ["-i", "go"], { ...env, TZ: given } as Record<string, string>);
  await shown(run, /Started\.[\s\S]*Ask anything/);
  return run;
}

test.each([
  ["no zone", undefined, "none"],
  ["the zone of the start", "Europe/Paris", "Europe/Paris"],
])("a command and a background host get %s, not the zone the program follows", async (_name, given, got) => {
  const run = await chatWhoseZoneIs(given);
  expect(written(join(project.folder, "zone"))).toBe(got);
  run.type("/b more\r");
  expect(await until(() => written(join(project.home, "host-zones")) || undefined)).toBe(got);
  run.type("\x04");
  expect(await run.child.exited).toBe(0);
});

test("the zone of the Mac is the link target, unless one was given at the start", async () => {
  const folder = await mkdtemp(join(tmpdir(), "pi-zone-"));
  try {
    const link = join(folder, "localtime");
    await symlink("/var/db/timezone/zoneinfo/America/New_York", link);
    expect(zoneOfTheMac(undefined, link)).toBe("America/New_York");
    expect(zoneOfTheMac("Europe/Paris", link)).toBeUndefined();
    expect(zoneOfTheMac(undefined, join(folder, "gone"))).toBeUndefined();
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});
