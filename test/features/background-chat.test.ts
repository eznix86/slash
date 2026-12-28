import { afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import { isAlive, until } from "~test/support/background.ts";
import { agent, bash, calls, createJobsProject, gone, pidsIn, type Project } from "~test/support/jobs.ts";
import { startInTerminal } from "~test/support/terminal.ts";

setDefaultTimeout(30_000);

let project: Project;
beforeEach(async () => (project = await createJobsProject()));
afterEach(async () => {
  for (const file of ["pids", "home/host-pids"]) {
    for (const pid of pidsIn(project, file === "pids" ? file : "../home/host-pids")) {
      if (isAlive(pid)) process.kill(pid, "SIGKILL");
    }
  }
  await project.remove();
});

const gated =
  "echo $$ > pids; echo $$ >> pids; while [ ! -f go ] && [ $SECONDS -lt 40 ]; do sleep 0.05; done; echo went";
const release = () => Bun.write(`${project.folder}/go`, "");

function chat(env: Record<string, string>) {
  return startInTerminal(project, ["-i", "go"], env);
}

async function shown(run: ReturnType<typeof chat>, part: string | RegExp) {
  await until(() => {
    const screen = run.display();
    return (typeof part === "string" ? screen.includes(part) : part.test(screen)) || undefined;
  });
  return run.display();
}

const places: [string, Record<string, string>][] = [
  ["in one process", { JOB_CONTROL: "off" }],
  ["in a host", {}],
];

for (const [name, env] of places) {
  test(`an idle chat wakes when a command ends and keeps what was typed, ${name}`, async () => {
    const run = chat({ ...env, ...calls(bash(gated)) });
    await shown(run, /Ask anything\s+1 command +↓ open/);
    run.type("half a thouht\x1b[D\x1b[D");
    await shown(run, "half a thouht");
    await release();
    await shown(run, "Heard: Background command 1");
    await shown(run, /› half a thouht\s*$/);
    run.type("g");
    const screen = await shown(run, "half a thought");
    expect(screen).toMatch(/● echo \$\$ .* ended · exit 0 · \d+s/);
    expect(screen).not.toContain("Answer to half");
    run.type("\r");
    await shown(run, "Answer to half a thought");
    await shown(run, /Answer to half a thought[\s\S]*Ask anything/);
    run.type("\x04");
    expect(await run.child.exited).toBe(0);
  });

  test(`esc asks again before it stops what runs in the background, ${name}`, async () => {
    const run = chat({ ...env, ...calls(bash(gated)) });
    await shown(run, /Ask anything\s+1 command +↓ open/);
    run.type("\x1b");
    await shown(run, `Esc again stops 1 command${"JOB_CONTROL" in env ? "" : " · ctrl+b keeps it"}`);
    expect(run.child.exitCode).toBeNull();
    run.type("\x1b");
    expect(await run.child.exited).toBe(0);
    expect(run.display()).toContain("Stopped 1 command");
    await gone(pidsIn(project));
  });
}

test("/tasks in a chat lists what runs, opens it and stops it with x twice", async () => {
  const run = chat(calls(bash(`echo started; ${gated}`)));
  await shown(run, /Ask anything\s+1 command +↓ open/);
  run.type("/tasks\r");
  const listed = await shown(run, "x twice stops");
  expect(listed).toMatch(/Commands\n› echo started/);
  run.type("\r");
  await shown(run, /echo started[^\n]*\n\n│ started[\s\S]*live · /);
  run.type("x");
  await shown(run, "press x again to stop");
  await Bun.sleep(200);
  run.type("x");
  await gone(pidsIn(project));
  await shown(run, "ended · esc back");
  run.type("\x1b");
  await shown(run, "› All tasks");
  run.type("\x1b");
  await shown(run, /Ask anything\s*$/);
  run.type("and now\r");
  await shown(run, /Answer to and now[\s\S]*Ask anything/);
  run.type("\x04");
  expect(await run.child.exited).toBe(0);
});

test("ctrl+b at the prompt keeps the command, an opened task shows it, and / tasks outside too", async () => {
  const run = chat(calls(bash(gated)));
  await shown(run, /Ask anything\s+1 command +↓ open/);
  run.type("\x02");
  await shown(run, "works in the background");
  expect(await run.child.exited).toBe(0);
  const pids = pidsIn(project);
  expect(pids.length).toBe(2);

  const listing = startInTerminal(project, ["tasks"]);
  await shown(listing, /└ {2}echo \$\$/);
  listing.type("\r");
  await shown(listing, /1 command +↓ open/);
  await release();
  await shown(listing, "Heard: Background command 1");
  await shown(listing, /Ask anything\s*$/);
  listing.type("\x04");
  expect(await listing.child.exited).toBe(0);
});

test("a chat in one process whose terminal closes leaves no command behind", async () => {
  const run = chat({ JOB_CONTROL: "off", ...calls(bash(gated)) });
  await shown(run, /Ask anything\s+1 command +↓ open/);

  run.child.kill("SIGHUP");

  await run.child.exited;
  await gone(pidsIn(project));
});

test("a chat in a host whose terminal closes keeps its command in a task, which ends when it has", async () => {
  const run = chat(calls(bash(gated)));
  await shown(run, /Ask anything\s+1 command +↓ open/);

  run.child.kill("SIGHUP");

  await run.child.exited;
  expect(pidsIn(project).every(isAlive)).toBe(true);
  await release();
  await gone(pidsIn(project, "../home/host-pids"));
  expect((await project.run("report", ["tasks"])).stdout).toStartWith("1\tfinished");
});

test("leaving stops a background subagent, and the next message does not bring it back", async () => {
  const run = chat(calls(agent("wait and look")));
  await shown(run, /Ask anything\s+1 agent +↓ open/);

  run.type("\x1b");
  await shown(run, "Esc again stops 1 agent");
  run.type("\x1b");

  expect(await run.child.exited).toBe(0);
  expect(run.display()).toContain("Stopped 1 agent");
});

test("/tasks in a chat with nothing at work opens the list of sessions and tasks", async () => {
  const run = chat({ FAUX_SCRIPT: "chat" });
  await shown(run, "Ask anything");
  run.type("/tasks\r");
  expect(await shown(run, "esc close")).toContain("Sessions");
});

test("/tasks in a chat with work lists the work first, and All tasks last", async () => {
  const run = chat(calls(bash(gated)));
  await shown(run, /Ask anything\s+1 command +↓ open/);
  run.type("/tasks\r");
  const listed = await shown(run, "x twice stops");
  expect(listed).toMatch(/Commands\n› echo[\s\S]*\n +All tasks/);
  run.type("\x1b[B");
  expect(await shown(run, /› All tasks/)).toContain("enter opens · esc back");
  run.type("\r");
  expect(await shown(run, "esc close")).toContain("Sessions");
});
