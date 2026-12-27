import { expect, setDefaultTimeout, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { folderName } from "~/sessions/folder.ts";
import { lastExchangeOf, summarizeSession } from "~/sessions/session-summary.ts";
import { until } from "~test/support/background.ts";
import { comparable, hostPids, release, shown, useProjects } from "~test/support/open-task.ts";
import { readUntil } from "~test/support/project.ts";
import { startInTerminal } from "~test/support/terminal.ts";

setDefaultTimeout(30_000);
const newProject = useProjects();

const FIGURES = /^\d\S* · \d+ MB.*$/gm;

async function started(env: Record<string, string> = {}, args = ["go"]) {
  const project = await newProject();
  await Bun.write(join(project.folder, "code.ts"), "openAgent();\n");
  const run = startInTerminal(project, args, { ...env, FAUX_SCRIPT: "agents" });
  const agentsAsked = () => {
    const asked = readFileSync(join(project.folder, "asked"), "utf8");
    expect(asked).toContain("read the helpers");
    expect(asked).toContain("fix the parser");
    return true;
  };
  await until(() => {
    try {
      return agentsAsked();
    } catch {
      return undefined;
    }
  });
  return { project, run };
}

test("the block of the agents is updated in place while they work and when they end", async () => {
  const { project, run } = await started({ JOB_CONTROL: "off" });

  const working = await shown(run, /1 of 3 done[\s\S]*fix the parser · Running while.*\d+s/);
  expect(working).toContain("● Agents · 1 of 3 done");
  expect(working).toMatch(/✓ find the callers · 1 step · \d+s/);
  run.type("\x0f");
  await shown(run, "│ Two callers.");
  run.type("\x0f");
  await release(project);
  expect(await run.child.exited).toBe(0);

  const screen = run.display();
  expect(screen).toContain("● Agents · 3 of 3 done");
  expect(screen).not.toContain("│ Report on fix the parser");
  expect(screen.match(/● Agents/g)).toHaveLength(1);
});

test("without a terminal each agent has one line at its start and one at its end", async () => {
  const project = await newProject();
  await release(project);

  const { stderr, exitCode } = await project.run("agents", ["go"]);

  const lines = stderr.split("\n").filter((line) => /agent/.test(line));
  expect(exitCode).toBe(0);
  expect(lines.filter((line) => line.startsWith("tool agent "))).toEqual([
    "tool agent explore: find the callers",
    "tool agent worker: read the helpers",
    "tool agent worker: fix the parser",
  ]);
  expect(lines.filter((line) => / done · \d+ steps? · \d+s$/.test(line))).toHaveLength(3);
  expect(lines).toHaveLength(6);
});

test("the screen is the same with and without the host", async () => {
  const screens: string[] = [];
  const environments: Record<string, string>[] = [{ JOB_CONTROL: "off" }, {}];
  for (const env of environments) {
    const { project, run } = await started(env);
    await release(project);
    await run.child.exited;
    const screen = comparable(project, run.display()).replace(FIGURES, "<figures>");
    screens.push(screen.replace(/\d+s$/gm, "<time>"));
    expect(hostPids(project)).toHaveLength("JOB_CONTROL" in env ? 0 : 1);
  }
  expect(screens[1]).toBe(screens[0]!);
});

test("after ctrl+b and in the opened task the agents go on and are shown", async () => {
  const { project, run } = await started();
  run.type("\x02");
  expect(await run.child.exited).toBe(0);

  const opened = startInTerminal(project, ["tasks"]);
  await opened.shows("↑↓ select");
  opened.type("\r");
  await shown(opened, /fix the parser · Running while.*\d+s/);
  await release(project);

  await shown(opened, "● Agents · 3 of 3 done");
});

test("ctrl+c stops the agents with the run and they show as stopped", async () => {
  const { run } = await started({ JOB_CONTROL: "off" });
  await shown(run, /1 of 3 done[\s\S]*read the helpers · Running while[\s\S]*fix the parser · Running while/);

  run.type("\x03\x03");

  expect(await run.child.exited).toBe(130);
  expect(run.display()).toContain("● Agents · 1 done · 2 stopped");
  expect(run.display()).toContain("└ stopped · fix the parser\n");
});

test("after a crash a finished agent is not run again, and an unfinished one goes on", async () => {
  const project = await newProject();
  await Bun.write(join(project.folder, "code.ts"), "openAgent();\n");
  const first = project.start("agents", ["go"]);
  const children = () => readFileSync(join(project.folder, "children"), "utf8").trim().split("\n");
  await readUntil(first.stderr, "agent find the callers done");
  const commands = () => readdirSync(project.folder).filter((name) => name.startsWith("running-"));
  await until(() => (commands().length === 2 ? true : undefined));
  first.kill("SIGKILL");
  await first.exited;
  await release(project);

  const { stderr, exitCode } = await project.run("agents", ["go"]);

  expect(exitCode).toBe(0);
  expect(stderr).toContain("agent fix the parser done · 1 step");
  expect(children().filter((task) => task === "find the callers")).toHaveLength(2);
  expect(children().filter((task) => task === "fix the parser")).toHaveLength(2);
  const [session] = await project.sessions();
  const saved = readFileSync(join(project.home, folderName(project.folder), session!, "main.jsonl"), "utf8");
  expect(saved).toContain("Report on fix the parser: ");
  expect(saved).toContain("Tool bash was interrupted");
});

test("the list of sessions and the last exchange know the conversation, not the tasks of its agents", async () => {
  const project = await newProject();
  await release(project);
  await project.run("agents", ["go"]);
  const [session] = await project.sessions();
  const path = join(project.home, folderName(project.folder), session!);

  expect(summarizeSession(path)).toMatchObject({ title: "go", messages: 2 });
  expect(lastExchangeOf(path).map(({ text }) => text)).toEqual(["go", "Done with it."]);
});
