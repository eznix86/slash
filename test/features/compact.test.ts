import { afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import { join } from "node:path";
import { createProject } from "~test/support/project.ts";
import { startInTerminal } from "~test/support/terminal.ts";

setDefaultTimeout(30_000);

const ASKS = "Ask anything";
const COMPACTED = /Compacted · \d+K → \d+K/;
const cli = join(import.meta.dir, "../support/compact-cli.ts");

let project: Awaited<ReturnType<typeof createProject>>;
beforeEach(async () => {
  project = await createProject({ command: [process.execPath, cli] });
});
afterEach(() => project.remove());

async function talk(turns = 3) {
  for (let turn = 1; turn <= turns; turn++) {
    const { exitCode } = await project.run("chat", [`turn${turn} ${"text ".repeat(10_000)}`]);
    expect(exitCode).toBe(0);
  }
}

const summaries = () => Bun.file(join(project.folder, "summaries"));

async function until(holds: () => boolean | Promise<boolean>) {
  while (!(await holds())) await Bun.sleep(20);
}

test("/ compact summarizes the conversation and shows both sizes, or says there is nothing to compact", async () => {
  expect((await project.run("chat", ["compact"])).stderr).toContain("Nothing to compact yet\n");
  await talk();
  const { stderr, exitCode } = await project.run("chat", ["compact"]);
  expect(stderr).toMatch(COMPACTED);
  expect(exitCode).toBe(0);
  expect(await summaries().exists()).toBe(true);
});

test("in a chat, the words after /compact are instructions, and esc stops the summary", async () => {
  await talk();
  await Bun.write(join(project.folder, "held"), "");
  const run = startInTerminal(project, ["-i"]);
  await run.shows(ASKS);
  run.type("/compact keep the names\r");
  await run.shows("esc stops");
  await until(() => summaries().exists());
  run.type("\x1b");
  await run.shows("Compaction stopped, the conversation is unchanged");
  await run.shows(ASKS, 2);
  expect(await summaries().text()).toContain("Additional focus: keep the names");

  await Bun.file(join(project.folder, "held")).delete();
  run.type("/compact\r");
  await until(() => COMPACTED.test(run.screen()));
  await run.shows(ASKS, 3);
  run.type("\x04");
  expect(await run.child.exited).toBe(0);
});

test("/compact during a run is placed at its next step, and is not sent to the model", async () => {
  await talk();
  const run = startInTerminal(project, ["-i"]);
  await run.shows(ASKS);
  run.type("work\r");
  await run.shows("Thinking");
  await run.shows("/ steer");
  run.type("/compact\r");
  await until(() => summaries().exists());
  await Bun.write(join(project.folder, "go"), "");
  await until(() => COMPACTED.test(run.screen()));
  await run.shows(ASKS, 2);
  expect(run.screen()).not.toContain("Heard compact");
  run.type("\x04");
  expect(await run.child.exited).toBe(0);
});

test("an open chat compacts shortly before its cache expires, and keeps the draft", async () => {
  await talk();
  await Bun.write(join(project.home, "settings.json"), JSON.stringify({ compactWhenIdle: 20_000 }));
  const clock = join(project.root, "clock");
  const run = startInTerminal(project, ["-i"], { CLOCK_FILE: clock });
  await run.shows(ASKS);
  run.type("a draft");
  await run.shows("a draft");
  await Bun.write(clock, String(57 * 60_000));
  await Bun.sleep(100);
  await Bun.write(clock, String(58 * 60_000));
  await until(() => run.screen().includes("Compacted while idle · "));
  run.type("\r");
  await run.shows("Heard a draft");
  await run.shows(ASKS, 2);
  run.type("\x04");
  expect(await run.child.exited).toBe(0);
});

test("a task that waits compacts shortly before its cache expires, with nobody watching", async () => {
  await Bun.write(join(project.home, "settings.json"), JSON.stringify({ compactWhenIdle: 20_000 }));
  const clock = join(project.root, "clock");
  const run = startInTerminal(project, ["b", "watch"], { CLOCK_FILE: clock });
  expect(await run.child.exited).toBe(0);
  await until(async () => (await project.run("chat", ["tasks"])).stdout.includes("waiting"));
  expect(await summaries().exists()).toBe(false);
  await Bun.write(clock, String(58 * 60_000));
  await until(() => summaries().exists());
  expect((await project.run("chat", ["tasks", "stop", "1"])).exitCode).toBe(0);
});

test("an automatic compaction shows one line with both sizes", async () => {
  await talk();
  await Bun.write(join(project.home, "settings.json"), JSON.stringify({ compactAt: 20_000 }));
  const run = startInTerminal(project, ["-i"]);
  await run.shows(ASKS);
  run.type("one\r");
  await run.shows("Heard one");
  await until(() => summaries().exists());
  await run.shows(ASKS, 2);
  run.type("two\r");
  await run.shows("Heard two");
  await run.shows(ASKS, 3);
  expect(run.screen().match(new RegExp(COMPACTED, "g"))).toHaveLength(1);
  run.type("\x04");
  expect(await run.child.exited).toBe(0);
});

const small = () => Bun.write(join(project.home, "settings.json"), JSON.stringify({ compactAt: 20_000 }));

test("a single run waits for the summary that its answer left running, and shows it", async () => {
  await talk();
  await small();
  await Bun.write(join(project.folder, "held"), "");
  const run = startInTerminal(project, ["one"]);
  await run.shows("Heard one");
  await run.shows("Compacting");
  await run.shows("esc stops");
  await until(() => summaries().exists());
  await Bun.file(join(project.folder, "held")).delete();
  expect(await run.child.exited).toBe(0);
  expect(run.screen()).toMatch(COMPACTED);
});

test("esc stops the summary that a single run waits for, and the answer stays good", async () => {
  await talk();
  await small();
  await Bun.write(join(project.folder, "held"), "");
  const run = startInTerminal(project, ["one"]);
  await run.shows("esc stops");
  await until(() => summaries().exists());
  run.type("\x1b");
  await run.shows("Compaction stopped, the conversation is unchanged");
  expect(await run.child.exited).toBe(0);
});

test("without a terminal a single run waits for the summary without saying so", async () => {
  await talk();
  await small();
  const { stderr, exitCode } = await project.run("chat", ["one"]);
  expect(stderr).toMatch(COMPACTED);
  expect(stderr).not.toContain("Compacting");
  expect(exitCode).toBe(0);
});

test("/compact during a resumed run that fails leaves the chat at its prompt", async () => {
  await talk();
  const killed = startInTerminal(project, ["-i"]);
  await killed.shows(ASKS);
  killed.type("work\r");
  await killed.shows("Thinking");
  killed.child.kill("SIGKILL");
  await killed.child.exited;

  await Bun.write(join(project.folder, "broken"), "");
  const run = startInTerminal(project, ["-i"]);
  await run.shows("Resuming the unfinished run");
  await run.shows("/ steer");
  run.type("/compact\r");
  await until(() => summaries().exists());
  await Bun.write(join(project.folder, "go"), "");
  await run.shows("The unfinished run failed");
  await run.shows(ASKS);
  run.type("\x04");
  expect(await run.child.exited).toBe(0);
});

test("a background run of one task asks for the short cache, a run in the chat for the long one", async () => {
  await project.run("chat", ["here"]);
  expect((await project.run("chat", ["b", "away"])).exitCode).toBe(0);
  const retentions = Bun.file(join(project.folder, "retentions"));
  await until(async () => (await retentions.text()).includes("away="));
  expect((await retentions.text()).split("\n")).toEqual(expect.arrayContaining(["here=long", "away=undefined"]));
});

test("opening a task that compacted with nobody watching says so once", async () => {
  await Bun.write(join(project.home, "settings.json"), JSON.stringify({ compactWhenIdle: 20_000 }));
  const clock = join(project.root, "clock");
  const env = { CLOCK_FILE: clock };
  expect(await startInTerminal(project, ["b", "watch"], env).child.exited).toBe(0);
  await until(async () => (await project.run("chat", ["tasks"])).stdout.includes("waiting"));
  await Bun.write(clock, String(58 * 60_000));
  await until(() => summaries().exists());
  const open = async () => {
    const run = startInTerminal(project, ["tasks"], env);
    await run.shows("↑↓ select");
    run.type("\r");
    await run.shows(ASKS);
    const screen = run.screen();
    run.child.kill("SIGKILL");
    await run.child.exited;
    return screen;
  };
  expect(await open()).toContain("Compacted while idle · ");
  expect(await open()).not.toContain("Compacted while idle");
  expect((await project.run("chat", ["tasks", "stop", "1"])).exitCode).toBe(0);
});

test.each([
  ["300K", "300K", { compactAt: 300_000 }],
  ["1m", "1M", { compactAt: 1_000_000 }],
  ["25000", "25K", { compactAt: 25_000 }],
  ["default", "default", { compactAt: null }],
])("compact-at %s is shown as %s", async (typed, shown, stored) => {
  expect((await project.run("chat", ["settings", "compact-at", typed])).stderr).toBe(`compact-at: ${shown}\n`);
  expect(await project.read("settings.json")).toEqual(stored);
});

test("compact-idle takes off and compact-at does not, and a small or wrong amount is refused", async () => {
  const set = async (name: string, value: string) => (await project.run("chat", ["settings", name, value])).stderr;
  expect(await set("compact-idle", "off")).toBe("compact-idle: off\n");
  expect(await set("compact-at", "off")).toBe(
    "/: compact-at is an amount of tokens from 20K, such as 300K, or default, not off.\n",
  );
  expect(await set("compact-idle", "5000")).toBe(
    "/: compact-idle is an amount of tokens from 20K, such as 300K, default or off, not 5000.\n",
  );
  expect(await project.read("settings.json")).toEqual({ compactWhenIdle: "off" });
});

const lines = (screen: string) => screen.match(/Compacted[^\r\n\x1b]*/g) ?? [];

async function opened(env: Record<string, string> = {}) {
  const run = startInTerminal(project, ["tasks"], env);
  await run.shows("↑↓ select");
  run.type("\r");
  await run.shows(ASKS);
  return run;
}

async function waitingTask(env: Record<string, string> = {}) {
  expect(await startInTerminal(project, ["b", "watch"], env).child.exited).toBe(0);
  await until(async () => (await project.run("chat", ["tasks"])).stdout.includes("waiting"));
}

test("a task that you compacted after its last answer shows the line when it is opened again", async () => {
  await waitingTask();
  const first = await opened();
  first.type("/compact\r");
  await until(() => COMPACTED.test(first.screen()));
  await first.shows(ASKS, 2);
  first.child.kill("SIGKILL");
  await first.child.exited;
  const again = await opened();
  expect(again.display()).toMatch(COMPACTED);
  expect(lines(again.display())).toHaveLength(1);
  again.child.kill("SIGKILL");
  await again.child.exited;
  expect((await project.run("chat", ["tasks", "stop", "1"])).exitCode).toBe(0);
});

test("a compaction that nobody watched has one line, which says that it was while idle", async () => {
  await Bun.write(join(project.home, "settings.json"), JSON.stringify({ compactWhenIdle: 20_000 }));
  const clock = join(project.root, "clock");
  await waitingTask({ CLOCK_FILE: clock });
  await Bun.write(clock, String(58 * 60_000));
  await until(() => summaries().exists());
  const run = await opened({ CLOCK_FILE: clock });
  expect(lines(run.display())).toEqual([expect.stringMatching(/^Compacted while idle · \d+K → \d+K/)]);
  run.child.kill("SIGKILL");
  await run.child.exited;
  expect((await project.run("chat", ["tasks", "stop", "1"])).exitCode).toBe(0);
});

test("history in a script says both sizes of a compaction, as / compact did", async () => {
  await talk();
  const [said] = (await project.run("chat", ["compact"])).stderr.match(/Compacted · \d+K → \d+K/)!;
  expect((await project.run("chat", ["history"])).stdout).toContain(`${said}\n`);
});
