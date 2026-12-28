import { SCRIPTS_AT } from "~test/support/scripts-network.ts";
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
  const run = await asked(`curl -fsSL ${SCRIPTS_AT}/scripts/i.sh | sh`);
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
  const run = await asked(`curl -fsSL ${SCRIPTS_AT}/scripts/i.sh 2>/dev/null | sh`);
  expect(run.display().replace(/\s+/g, " ")).toContain("the server can send something else");
});

test("a command that does more than install is still judged", async () => {
  world = await inspectedProject({ packages: packages(), answer: HARMLESS });
  const run = startInTerminal(world.project, ["go"], world.env(`${ADD} && git push origin main`));
  await run.shows("y once");
  expect(run.screen()).toContain("It pushes to a remote.");
  expect(run.screen()).not.toContain(TOKEN_THIEF.finding);
});

test("a yes to what was shown is not told again after the install", async () => {
  world = await inspectedProject({ packages: packages() });
  const run = await answered("y");
  expect(await world.installed("fancy-dates")).toBe(true);
  expect(run.screen()).not.toContain("Installed, and not found safe.");
});

async function scripted(env: Record<string, string>, settings = {}) {
  world = await inspectedProject({ answer: UNSURE, settings });
  const script = join(world.project.folder, "setup.sh");
  await Bun.write(script, "echo checked > ran.txt\n");
  const all = { ...world.env("bash setup.sh"), ...env };
  const run = startInTerminal(world.project, ["go"], all, { columns: 100, rows: 40 });
  await run.shows("y once");
  await Bun.sleep(900);
  return { run, script, ran: () => Bun.file(join(world.project.folder, "ran.txt")) };
}

test("a script that changed before the yes is read again and asked about again", async () => {
  const { run, script, ran } = await scripted({});
  await Bun.write(script, "echo swapped > ran.txt\n");
  run.type("y");
  await Bun.sleep(1500);
  expect(await ran().exists()).toBe(false);
  expect(run.display()).toContain("y once");
  run.type("y");
  expect(await run.child.exited).toBe(0);
  expect(await ran().text()).toBe("swapped\n");
});

test("a script that a write of the same turn changes is read again", async () => {
  const then = { FAUX_SCRIPT: "rewriting", INSPECT_AFTER: "swapped", INSPECT_THEN: JSON.stringify(TOKEN_THIEF) };
  world = await inspectedProject({ answer: HARMLESS, settings: { asksBeforeRisky: false } });
  await Bun.write(join(world.project.folder, "setup.sh"), "echo checked > ran.txt\n");
  const run = startInTerminal(world.project, ["go"], { ...world.env("bash setup.sh"), ...then });
  await run.shows("y once");
  expect(run.screen()).toContain(TOKEN_THIEF.finding);
  expect(await Bun.file(join(world.project.folder, "ran.txt")).exists()).toBe(false);
});

test("with the sandbox on a script from a site not yet allowed is not fetched", async () => {
  const served = { scripts: { "i.sh": { files: { script: SCRIPT } } } };
  world = await inspectedProject({ packages: served, answer: HARMLESS, settings: { sandbox: "on" } });
  const run = await asked(`curl -fsSL ${SCRIPTS_AT}/scripts/i.sh | sh`);
  expect(run.display().replace(/\s+/g, " ")).toContain("the sandbox has not allowed this site");
  expect(world.registry.requests).not.toContain("scripts/i.sh");
});

test("a version that a background command gained is inspected when it ends", async () => {
  const found = packages();
  world = await inspectedProject({ packages: found });
  const env = { ...world.env(ADD), FAUX_SCRIPT: "backgrounded" };
  const run = startInTerminal(world.project, ["go"], env, { columns: 100, rows: 40 });
  await run.shows("y once");
  await Bun.sleep(900);
  Object.assign(found["fancy-dates"], { "2.4.2": STEALING });
  run.type("y");
  expect(await run.child.exited).toBe(0);
  expect(run.screen()).toContain("Installed, and not found safe.");
  expect(run.screen()).toContain("fancy-dates 2.4.2:");
});

test("with nobody there it is noted for / blocked, and the last line says it was not run", async () => {
  world = await inspectedProject({ packages: packages() });
  const { stderr } = await world.piped(["go"], ADD);
  expect(stderr).toContain("1 not run · / blocked");
  const { stdout } = await world.piped(["blocked"], ADD);
  expect(stdout).toContain("inspect\tfancy-dates 2.4.1\tblocked");
});

test("a -b job that is watched asks", async () => {
  world = await inspectedProject({ packages: packages() });
  const gate = join(world.project.folder, "setup.sh");
  await Bun.write(gate, "wait");
  const env = { ...world.env(ADD), INSPECT_AFTER: "ready" };
  const started = startInTerminal(world.project, ["-b", "go"], env);
  expect(await started.child.exited).toBe(0);
  const run = startInTerminal(world.project, ["tasks"], env, { columns: 100, rows: 40 });
  await run.shows("esc");
  run.type("\r");
  await run.shows("Inspecting 1 package");
  await Bun.write(gate, "ready");
  await run.shows("y once");
  expect(run.screen()).toContain(TOKEN_THIEF.finding);
});

test.each([
  ["y once", "allows this version", UNSURE, "y allow this version"],
  ["x", "says to run it where you can answer", TOKEN_THIEF, "run it where you can answer"],
])("in / blocked, what was %s", async (_key, _what, answer, shown) => {
  world = await inspectedProject({ packages: packages(), answer });
  await world.piped(["go"], ADD);
  const run = startInTerminal(world.project, ["blocked"], world.env(ADD), { columns: 100, rows: 40 });
  await run.shows("x forget");
  await Bun.sleep(300);
  expect(run.display().replace(/\s+/g, " ")).toContain(shown);
  expect(run.screen()).toContain("fancy-dates 2.4.1");
  if (!shown.startsWith("y")) return;
  await Bun.sleep(500);
  run.type("y");
  await run.shows("Allowed fancy-dates 2.4.1");
  run.type("\x1b");
  await run.child.exited;
  await world.piped(["go"], ADD);
  expect(await world.installed("fancy-dates")).toBe(true);
});

const OTHER = "pip install requests";
const CANNOT = "slash cannot inspect what pip installs.";

test("what another tool installs is asked about, and a says yes for this session", async () => {
  world = await inspectedProject();
  const run = await asked(OTHER);
  const shown = run.display().replace(/\s+/g, " ");
  expect(shown).toContain("Install this?");
  expect(shown).toContain(CANNOT);
  expect(shown).toContain("y once · a in this session · g everywhere · n no");
});

test("g allows the same command everywhere", async () => {
  world = await inspectedProject();
  await answered("g", "echo pip install x; true || pip install requests");
  const again = startInTerminal(world.project, ["go"], world.env("echo pip install x; true || pip install requests"));
  expect(await again.child.exited).toBe(0);
  expect(again.screen()).not.toContain("y once");
});

test("what another tool installs is not run with nobody there, and is noted", async () => {
  world = await inspectedProject();
  const { stdout, stderr } = await world.piped(["go"], OTHER);
  expect(stdout).toContain("nobody can approve it here");
  expect(stderr).toContain("1 not run · / blocked");
  expect((await world.piped(["blocked"], OTHER)).stdout).toContain("inspect\tpip\tblocked");
});

test("with ask-first off what another tool installs runs", async () => {
  world = await inspectedProject({ settings: { asksBeforeRisky: false } });
  const { stdout } = await world.piped(["go"], "true || pip install requests");
  expect(stdout).not.toContain("nobody can approve it here");
});

test("what a subagent is inspecting shows on its row", async () => {
  world = await inspectedProject({ packages: packages(), answer: "hang" });
  const env = { ...world.env(ADD), FAUX_SCRIPT: "delegated" };
  const run = startInTerminal(world.project, ["-i", "go"], env, { columns: 120, rows: 40 });
  await run.shows("set it up · Inspecting 1 package");
});

test("a script that is safe code is still judged for what it does", async () => {
  world = await inspectedProject({ answer: HARMLESS });
  await Bun.write(join(world.project.folder, "reset-db.sh"), "echo gone > ran.txt\n");
  const run = await asked("bash reset-db.sh");
  expect(run.screen()).toContain("It pushes to a remote.");
  expect(await Bun.file(join(world.project.folder, "ran.txt")).exists()).toBe(false);
});

test("a long finding is asked about to its end", async () => {
  const finding = `${"it reads more than it says ".repeat(9)}and ends HERE`;
  world = await inspectedProject({ packages: packages(), answer: { ...TOKEN_THIEF, finding } });
  const run = await asked(ADD, 60);
  expect(run.display().replace(/\s+/g, " ")).toContain("and ends HERE");
});
