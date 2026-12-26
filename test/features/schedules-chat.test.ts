import { afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import { createJobsProject, endStarted, type Project } from "~test/support/jobs.ts";
import { DAY, passTime, promptsHeard, schedule, withClock } from "~test/support/schedules.ts";
import { startInTerminal } from "~test/support/terminal.ts";
import { shown } from "~test/support/open-task.ts";

setDefaultTimeout(30_000);

let project: Project;
beforeEach(async () => (project = await createJobsProject()));
afterEach(async () => {
  endStarted(project);
  await project.remove();
});

const chat = (env: Record<string, string>, args = ["-i", "go"]) => startInTerminal(project, args, env);
const create = () => schedule("check the build");

const places: [string, Record<string, string>][] = [
  ["in one process", { JOB_CONTROL: "off" }],
  ["in a host", {}],
];

for (const [name, env] of places) {
  test(`an idle chat wakes at the time, keeps what was typed, and pauses on esc twice, ${name}`, async () => {
    const run = chat({ ...env, ...withClock(project, create()) });
    await shown(run, /Started\.[\s\S]*Ask anything/);
    run.type("half a thou");
    await shown(run, "half a thou");
    await passTime(project, DAY);
    await shown(run, 'Heard: Scheduled "check the build" is due');
    const screen = await shown(run, /› half a thou\s*$/);
    expect(screen).toMatch(/● check the build · scheduled (\w+ \d+ )?09:00/);
    for (let typed = "half a thou".length; typed > 0; typed--) run.type("\x7f");
    await shown(run, "Ask anything");
    run.type("\x1b");
    await shown(run, `Esc again pauses 1 schedule${"JOB_CONTROL" in env ? "" : " · ctrl+b keeps it running"}`);
    run.type("\x1b");
    expect(await run.child.exited).toBe(0);
    expect(run.display()).toContain("Paused 1 schedule");
  });

  test(`a time that passed while the chat was closed runs once when it opens again, ${name}`, async () => {
    const first = chat({ ...env, ...withClock(project, create()) });
    await shown(first, /Started\.[\s\S]*Ask anything/);
    first.type("\x03");
    expect(await first.child.exited).toBe(0);
    await passTime(project, 3 * DAY);
    const again = chat({ ...env, ...withClock(project, create()) }, ["-i"]);
    await shown(again, /1 schedule active · next (\w+ \d+ )?09:00/);
    await shown(again, /Heard: Scheduled "check the build" is due[\s\S]*Ask anything/);
    await Bun.sleep(300);
    expect(promptsHeard(project, "is due")).toHaveLength(1);
    again.type("\x03");
    expect(await again.child.exited).toBe(0);
  });
}
