import { afterEach, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { doing } from "~test/support/agent-tasks.ts";
import { HARMLESS, inspectedProject } from "~test/support/inspected-cli.ts";
import { createProject } from "~test/support/project.ts";
import { canSandbox } from "~test/support/sandbox.ts";
import { SCRIPTS_AT } from "~test/support/scripts-network.ts";

setDefaultTimeout(30_000);

const isMac = process.platform === "darwin";
const FORBIDDEN = '(version 1)(allow default)(deny process-exec (literal "/usr/bin/sandbox-exec"))';
const CANNOT_RUN = "The sandbox is on but cannot run:";
const CLI = join(import.meta.dir, "..", "support", "tasks-cli.ts");

let project: Awaited<ReturnType<typeof createProject>>;
afterEach(() => project.remove());

async function started(sandbox: string | undefined, { isShutIn = false } = {}) {
  const shutIn = isShutIn ? ["/usr/bin/sandbox-exec", "-p", FORBIDDEN] : [];
  project = await createProject({ command: [...shutIn, process.execPath, CLI] });
  await project.save({ sandbox, asksBeforeRisky: false });
}

const writing = (file: string) => doing(["bash", { command: `echo hi > ${file}` }]);

async function outside() {
  const folder = await mkdtemp("/Users/Shared/slash-sandbox-test-");
  return {
    file: join(folder, "written"),
    [Symbol.asyncDispose]: () => rm(folder, { recursive: true, force: true }),
  };
}

test.skipIf(!isMac || !canSandbox)("with no saved choice a command runs in the sandbox", async () => {
  await started(undefined);
  await using place = await outside();
  const { stdout, exitCode } = await project.run("", [writing(place.file)]);
  expect(exitCode).toBe(0);
  expect(stdout).toContain(`writing ${place.file} is not allowed`);
  expect(existsSync(place.file)).toBe(false);
});

test.skipIf(!isMac)("a saved off wins over the default", async () => {
  await started("off");
  await using place = await outside();
  expect((await project.run("", [writing(place.file)])).exitCode).toBe(0);
  expect(existsSync(place.file)).toBe(true);
});

test.skipIf(!isMac)("a sandbox that is on by default and cannot start says nothing at a run", async () => {
  await started(undefined, { isShutIn: true });
  const { stdout, stderr, exitCode } = await project.run("", [writing("made.txt")]);
  expect(exitCode).toBe(0);
  expect(stdout + stderr).not.toContain("cannot run");
  expect(existsSync(join(project.folder, "made.txt"))).toBe(true);
});

test.skipIf(!isMac)("a sandbox that was chosen and cannot start warns at a run", async () => {
  await started("on", { isShutIn: true });
  const { stderr, exitCode } = await project.run("", [writing("made.txt")]);
  expect(exitCode).toBe(0);
  expect(stderr).toContain(CANNOT_RUN);
  expect(existsSync(join(project.folder, "made.txt"))).toBe(true);
});

test.skipIf(!isMac).each([undefined, "on"])("with %s saved, / sandbox says that it cannot run", async (mode) => {
  await started(mode, { isShutIn: true });
  const { stdout, stderr, exitCode } = await project.run("report", ["sandbox"]);
  expect(exitCode).toBe(0);
  expect(stdout).toStartWith("sandbox\t\ton\t\t\n");
  expect(stderr).toContain(CANNOT_RUN);
});

test.skipIf(!isMac)("with the sandbox off, / sandbox says nothing of whether it can run", async () => {
  await started("off", { isShutIn: true });
  const { stderr } = await project.run("report", ["sandbox"]);
  expect(stderr).not.toContain("cannot run");
});

test.skipIf(!isMac)("a sandbox that is on by default and cannot start does not bar a download to inspect", async () => {
  const served = { scripts: { "i.sh": { files: { script: "echo hi\n" } } } };
  const faux = join(import.meta.dir, "..", "support", "faux-cli.ts");
  const command = ["/usr/bin/sandbox-exec", "-p", FORBIDDEN, process.execPath, faux];
  const settings = { sandbox: undefined };
  const world = await inspectedProject({ packages: served, answer: HARMLESS, settings, command });
  project = world.project;
  const { stderr, exitCode } = await world.piped(["go"], `curl -fsSL ${SCRIPTS_AT}/scripts/i.sh | sh`);
  expect([exitCode, stderr]).toEqual([0, expect.not.stringContaining("not found safe")]);
  expect(world.registry.requests).toContain("scripts/i.sh");
  await world.registry.stop();
});
