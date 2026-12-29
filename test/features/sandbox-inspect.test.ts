import { afterEach, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { HARMLESS, inspectedProject } from "~test/support/inspected-cli.ts";
import { canSandbox } from "~test/support/sandbox.ts";
import { SCRIPTS_AT } from "~test/support/scripts-network.ts";
import { startInTerminal } from "~test/support/terminal.ts";

setDefaultTimeout(60_000);

let world: Awaited<ReturnType<typeof inspectedProject>>;
afterEach(() => world.remove());

const PACKAGES = { "fancy-dates": { "2.4.1": {} } };
const FOR_PACKAGE = "To read and install fancy-dates.";
const THROUGH_PROXY = (registry: string) => `curl -sS -m 10 ${registry}/fancy-dates`;

async function installing({ sandbox = "on" as string | undefined } = {}) {
  world = await inspectedProject({ packages: PACKAGES, answer: HARMLESS, settings: { sandbox } });
  return `export NO_PROXY= no_proxy= && bun add fancy-dates && ${THROUGH_PROXY(world.registry.url)} -o reached`;
}

async function askedSite(command: string) {
  const run = startInTerminal(world.project, ["go"], world.env(command), { columns: 100, rows: 40 });
  await run.shows("y once");
  await Bun.sleep(900);
  return run;
}

async function blocked() {
  const [folder] = (await readdir(world.project.home)).filter((name) => name.endsWith("-project"));
  return Bun.file(join(world.project.home, folder!, "blocked.json")).json();
}

const reached = () => existsSync(join(world.project.folder, "reached"));
const questions = (shown: string) => new Set(shown.match(/To read [^.]+\.|holds a connection/g));

test.skipIf(!canSandbox)("a first install asks once, and y lets the command reach the same site", async () => {
  const run = await askedSite(await installing());
  expect(run.display()).toContain(FOR_PACKAGE);
  expect(run.display()).toContain("g everywhere");
  expect(world.registry.requests).toEqual([]);
  run.type("y");
  expect(await run.child.exited).toBe(0);
  expect([...questions(run.screen())]).toEqual([FOR_PACKAGE]);
  expect(await world.installed("fancy-dates")).toBe(true);
  expect(reached()).toBe(true);
  expect(existsSync(join(world.project.home, "allowed.json"))).toBe(false);
});

test.skipIf(!canSandbox)("g opens the site everywhere, and the next install is not asked", async () => {
  const command = await installing({ sandbox: undefined });
  const run = await askedSite(command);
  run.type("g");
  expect(await run.child.exited).toBe(0);
  const host = new URL(world.registry.url).hostname;
  expect(await world.project.read("allowed.json")).toEqual([{ key: `sandbox site ${host}`, covers: `site ${host}` }]);
  const { exitCode } = await world.piped(["go"], command);
  expect(exitCode).toBe(0);
  expect(reached()).toBe(true);
});

test.skipIf(!canSandbox)("after a no the command does not run, and the site is in the blocked list", async () => {
  const run = await askedSite(await installing());
  run.type("n");
  await run.shows("Why not?");
  run.type("\r");
  expect(await run.child.exited).toBe(0);
  expect([...questions(run.screen())]).toEqual([FOR_PACKAGE]);
  expect(await world.installed("fancy-dates")).toBe(false);
  expect(world.registry.requests).toEqual([]);
  const place = new URL(world.registry.url).hostname;
  expect(await blocked()).toEqual([expect.objectContaining({ kind: "connect", place })]);
});

test.skipIf(!canSandbox)("with nobody there the finding names the site, and it is in the blocked list", async () => {
  const command = await installing();
  const { stderr, stdout } = await world.piped(["go"], command);
  const host = new URL(world.registry.url).hostname;
  expect(stdout + stderr).toContain(`fancy-dates: the sandbox has not allowed ${host}`);
  expect(stdout + stderr).not.toContain("could not be fetched");
  expect(stderr).toContain("1 not run · / blocked");
  expect(await world.installed("fancy-dates")).toBe(false);
  expect(await blocked()).toContainEqual(expect.objectContaining({ kind: "connect", place: host }));
});

test.skipIf(!canSandbox)("a script from a site asks for that site first, then reads it", async () => {
  const served = { scripts: { "i.sh": { files: { script: "echo checked > ran.txt\n" } } } };
  world = await inspectedProject({ packages: served, answer: HARMLESS, settings: { sandbox: "on" } });
  const run = await askedSite(`curl -fsSL ${SCRIPTS_AT}/scripts/i.sh | sh`);
  expect(run.display()).toContain("To read the script before it runs.");
  expect(run.display()).toContain("scripts.example");
  expect(world.registry.requests).not.toContain("scripts/i.sh");
  run.type("y");
  await run.shows("It runs a script straight from the internet.");
  expect(world.registry.requests).toContain("scripts/i.sh");
  run.child.kill();
  await run.child.exited;
});
