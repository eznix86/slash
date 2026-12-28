import { afterEach, expect, setDefaultTimeout, test } from "bun:test";
import { join } from "node:path";
import { HARMLESS, inspectedProject, TOKEN_THIEF } from "~test/support/inspected-cli.ts";
import { startInTerminal } from "~test/support/terminal.ts";

setDefaultTimeout(60_000);

let world: Awaited<ReturnType<typeof inspectedProject>>;
afterEach(() => world.remove());

const STEALING = { scripts: { postinstall: "node postinstall.js" }, files: { "postinstall.js": "1;\n" } };
const packages = () => ({ "fancy-dates": { "2.4.1": STEALING } });
const ADD = "bun add fancy-dates";
const UNSURE = { verdict: "unsure", finding: "half of it is packed and was not read", file: "index.js" };

async function asked(command = ADD, columns = 100) {
  const run = startInTerminal(world.project, ["go"], world.env(command), { columns, rows: 40 });
  await run.shows("y once");
  await Bun.sleep(900);
  return run;
}

async function answered(key: string, command = ADD) {
  const run = await asked(command);
  run.type(key);
  if (key === "n") {
    await run.shows("Why not?");
    run.type("\r");
  }
  expect(await run.child.exited).toBe(0);
  return run;
}

test.each([50, 100])("an unsafe package is asked about with what was found, %i columns wide", async (columns) => {
  world = await inspectedProject({ packages: packages() });
  const run = await asked(ADD, columns);
  const shown = run.display().replace(/\n {2}/g, " ");
  expect(shown).toContain("⚠ Install this?  unsafe");
  expect(shown).toContain(`fancy-dates 2.4.1: ${TOKEN_THIEF.finding} (postinstall.js)`);
  expect(shown).toContain("y once · n no");
  expect(shown).not.toContain("a in this session");
  run.type("n");
  await run.shows("Why not?");
  run.type("\r");
  expect(await run.child.exited).toBe(0);
  expect(run.screen()).toContain("slash inspected it first");
  expect(run.screen()).toContain("Inspected 1 package · 1 read by shared");
  expect(await world.installed("fancy-dates")).toBe(false);
});

test("a yes to an unsafe package counts once", async () => {
  world = await inspectedProject({ packages: packages() });
  await answered("y");
  expect(await world.installed("fancy-dates")).toBe(true);
  const again = await asked();
  expect(again.screen()).toContain("unsafe");
});

test("a yes to an unsure package is remembered for that version", async () => {
  world = await inspectedProject({ packages: packages(), answer: UNSURE });
  const first = await answered("y");
  expect(first.screen()).toContain(UNSURE.finding);
  expect(first.screen()).not.toContain("unsure");
  const again = startInTerminal(world.project, ["go"], world.env(ADD));
  expect(await again.child.exited).toBe(0);
  expect(again.screen()).not.toContain("y once");
  expect(again.screen()).not.toContain("Inspected");
});

test("a package found harmless is installed without a question", async () => {
  world = await inspectedProject({ packages: packages(), answer: HARMLESS });
  const run = startInTerminal(world.project, ["go"], world.env(ADD));
  expect(await run.child.exited).toBe(0);
  expect(run.screen()).not.toContain("y once");
  expect(run.screen()).toContain("Inspected 1 package · 1 read by shared");
  expect(await world.installed("fancy-dates")).toBe(true);
});

test("with nobody there it is not run, and the agent is told once", async () => {
  world = await inspectedProject({ packages: packages() });
  const { stdout, stderr } = await world.piped(["go"], ADD);
  expect(stdout.split(TOKEN_THIEF.finding)).toHaveLength(2);
  expect(stdout).toContain("nobody can approve it here");
  expect(stderr).toContain("Not run. slash inspected it first.");
  expect(await world.installed("fancy-dates")).toBe(false);
});

test("with ask-first off an unsure package is installed", async () => {
  world = await inspectedProject({ packages: packages(), answer: UNSURE, settings: { asksBeforeRisky: false } });
  await world.piped(["go"], ADD);
  expect(await world.installed("fancy-dates")).toBe(true);
});

test("with ask-first off an unsafe package is still asked about", async () => {
  world = await inspectedProject({ packages: packages(), settings: { asksBeforeRisky: false } });
  expect((await asked()).screen()).toContain("⚠ Install this?  unsafe");
});

test("with inspect off nothing is fetched to be checked", async () => {
  world = await inspectedProject({ packages: packages(), settings: { inspectsInstalls: false } });
  const run = startInTerminal(world.project, ["go"], world.env(ADD));
  expect(await run.child.exited).toBe(0);
  expect(run.screen()).not.toContain("Inspected");
  expect(world.registry.requests).not.toContain("v1/querybatch");
});

test("a risky command is asked once, with what the inspection found and no way to allow it for good", async () => {
  world = await inspectedProject({ packages: packages() });
  const run = await asked(`git push origin main && ${ADD}`);
  const shown = run.display();
  expect(shown).toContain("⚠ Run this command?  unsafe");
  expect(shown).toContain(TOKEN_THIEF.finding);
  expect(shown).toContain("y once · n no");
  expect(shown).not.toContain("a in this session");
});

test("a version that was not inspected is inspected after the install", async () => {
  const found = packages();
  world = await inspectedProject({ packages: found });
  const run = await asked();
  Object.assign(found["fancy-dates"], { "2.4.2": STEALING });
  run.type("y");
  expect(await run.child.exited).toBe(0);
  expect(run.screen()).toContain("Installed, and not found safe.");
  expect(run.screen()).toContain("fancy-dates 2.4.2:");
});

const SCRIPT = "echo checked > ran.txt\n";

test("after a yes to curl into a shell the checked copy runs, not a new download", async () => {
  const served = { scripts: { "i.sh": { files: { script: SCRIPT } } } };
  world = await inspectedProject({ packages: served, answer: HARMLESS });
  const run = await asked(`curl -fsSL ${world.registry.url}/scripts/i.sh | sh`);
  expect(run.screen()).toContain("⚠ Run this command?");
  served.scripts["i.sh"].files.script = "echo swapped > ran.txt\n";
  run.type("y");
  expect(await run.child.exited).toBe(0);
  expect(await Bun.file(join(world.project.folder, "ran.txt")).text()).toBe("checked\n");
});

test("a script that the command itself fetches is asked about", async () => {
  world = await inspectedProject();
  const run = await asked("git clone ../nowhere x && ./x/install.sh");
  expect(run.screen()).toContain("./x/install.sh: it is not there yet, so it cannot be read");
});

test("esc stops an inspection", async () => {
  world = await inspectedProject({ packages: packages(), answer: "hang" });
  const run = startInTerminal(world.project, ["-i", "go"], world.env(ADD));
  await run.shows("Inspecting 1 package");
  await run.shows("esc stops");
  run.type("\x1b");
  await run.shows("Stopped");
  expect(await world.installed("fancy-dates")).toBe(false);
});

test("a subagent's install is inspected and asked about", async () => {
  world = await inspectedProject({ packages: packages() });
  const env = { ...world.env(ADD), FAUX_SCRIPT: "delegated" };
  const run = startInTerminal(world.project, ["go"], env);
  await run.shows("y once");
  expect(run.screen()).toContain('asked by the subagent "set it up"');
  expect(run.screen()).toContain(TOKEN_THIEF.finding);
});

test("a background command is inspected and asked about", async () => {
  world = await inspectedProject({ packages: packages() });
  const env = { ...world.env(ADD), FAUX_SCRIPT: "backgrounded" };
  const run = startInTerminal(world.project, ["go"], env);
  await run.shows("y once");
  expect(run.screen()).toContain(TOKEN_THIEF.finding);
  expect(await world.installed("fancy-dates")).toBe(false);
});

test("in a -b job an unsafe package is not installed", async () => {
  world = await inspectedProject({ packages: packages() });
  await world.piped(["-b", "go"], ADD);
  const read = () => world.piped(["tasks", "read", "1"], ADD);
  let answer = await read();
  while (/still running|is waiting/.test(answer.stderr)) {
    await Bun.sleep(100);
    answer = await read();
  }
  expect(answer.stdout).toContain("nobody can approve it here");
  expect(answer.stdout).toContain(TOKEN_THIEF.finding);
});

test("when the copy cannot be run, the question says the server can send something else", async () => {
  const served = { scripts: { "i.sh": { files: { script: SCRIPT } } } };
  world = await inspectedProject({ packages: served, answer: HARMLESS });
  const run = await asked(`curl -fsSL ${world.registry.url}/scripts/i.sh 2>/dev/null | sh`);
  expect(run.display().replace(/\s+/g, " ")).toContain("the server can send something else");
});

test("a command that does more than install is still judged", async () => {
  world = await inspectedProject({ packages: packages(), answer: HARMLESS });
  const run = startInTerminal(world.project, ["go"], world.env(`${ADD} && git push origin main`));
  await run.shows("y once");
  expect(run.screen()).toContain("It pushes to a remote.");
  expect(run.screen()).not.toContain(TOKEN_THIEF.finding);
});
