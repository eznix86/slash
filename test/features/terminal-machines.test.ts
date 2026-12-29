import { restoreEnv } from "~test/support/restore-env.ts";
import { afterAll, afterEach, beforeAll, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { until } from "~test/support/background.ts";
import { notScratchOfAMachine } from "~test/support/not-scratch.ts";
import { createProject } from "~test/support/project.ts";
import { startSshd } from "~test/support/sshd.ts";
import { startInTerminal } from "~test/support/terminal.ts";

setDefaultTimeout(30_000);

const cli = join(import.meta.dir, "../support/machines-cli.ts");

let sshd: Awaited<ReturnType<typeof startSshd>>;
let project: Awaited<ReturnType<typeof createProject>>;
const before = process.env.SLASH_SSH_CONFIG;

beforeAll(async () => {
  sshd = await startSshd();
  process.env.SLASH_SSH_CONFIG = sshd.config;
});
afterAll(async () => {
  restoreEnv("SLASH_SSH_CONFIG", before);
  await sshd.stop();
});
beforeEach(
  async () => (project = await createProject({ command: [process.execPath, cli], parent: notScratchOfAMachine() })),
);
afterEach(() => project.remove());

async function settings(asksBeforeRisky: boolean, ...machines: object[]) {
  await project.save({ asksBeforeRisky });
  await writeFile(join(project.home, "machines.json"), JSON.stringify({ machines }));
}

const shop = { host: "shop.invalid", name: "shop", production: true };
const env = () => ({ SHELL: "/bin/sh", HOME: project.root });

const terminal = (args: object): [string, object] => ["terminal", args];
const opened = (command?: string, until?: string) => [terminal({ action: "open", command, until })];
const typed = (text: string, id = "t1") => [terminal({ action: "type", id, text })];

async function alone(calls: [string, object][][]) {
  const child = Bun.spawn([...project.command, "go"], {
    cwd: project.folder,
    env: { ...project.env("report"), ...env(), FAUX_CALLS: JSON.stringify(calls) },
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  const stdout = await new Response(child.stdout).text();
  expect(await child.exited).toBe(0);
  return JSON.parse(stdout.split("\n")[0]!) as string[];
}

const asked = (calls: [string, object][][]) =>
  startInTerminal(project, ["go"], { ...env(), FAUX_CALLS: JSON.stringify(calls) });

test.each([false, true])(
  "without a terminal ssh to a production machine is refused, typed or opened, asking %p",
  async (asksBeforeRisky) => {
    await settings(asksBeforeRisky, shop);
    const results = await alone([opened(), typed("ssh shop\n"), opened("ssh shop"), typed('ssh "$HOST"\n')]);
    expect(results[1]).toContain("so it did not run. It reaches shop, a production machine.");
    expect(results[2]).toContain("so it did not run. It reaches shop, a production machine.");
    expect(results[3]).toContain("so it did not run. It may reach a production machine: the host is not known.");
  },
);

test("with asking off, a line that cannot be read is refused while a machine is marked", async () => {
  await settings(false, shop);
  const results = await alone([
    opened(),
    typed("!!\n"),
    [terminal({ action: "type", id: "t1", keys: ["up", "enter"] })],
  ]);
  for (const refused of results.slice(1)) {
    expect(refused).toContain("so it did not run. It may reach a production machine: the line cannot be read.");
  }
});

test("a line from the history of the shell is always asked about", async () => {
  await settings(true);
  const results = await alone([opened(), typed("echo one\n"), typed("!!\n")]);
  expect(results[2]).toContain(
    "so it did not run. It runs a line from the history of the shell, which cannot be read.",
  );
});

test("with asking off, a typed ssh to a production machine is asked, and only y allows it", async () => {
  await settings(false, shop);
  const run = asked([opened(), typed("ssh shop\n")]);
  await run.shows("y once");
  expect(run.display()).toContain("Run this in t1?\n\n  ssh shop\n\n  It reaches shop, a production machine.");
  expect(run.display()).not.toContain("a in this session");
  run.type("n");
  await run.shows("Why not?");
  run.type("\r");
  expect(await run.child.exited).toBe(0);
});

const sshTo = (command: string) => `ssh -tt -F ${sshd.config} alpha ${command}`;

test("while ssh to a production machine is in front, each typed line is asked, also with asking off", async () => {
  await settings(false, { host: "alpha", name: "web1", production: true });
  const written = join(project.root, "written");
  const run = asked([opened(sshTo(`tee ${written}`)), typed("first\n"), typed("second\n")]);
  const offered = (question: string) =>
    until(() => run.display().includes(`${question}\n\ny once · n no`) || undefined);
  await run.shows("y once");
  expect(run.display()).toContain("It reaches web1, a production machine.");
  run.type("y");
  await offered("Run this in t1?  production\n\n  first\n\n  It works on a production machine.");
  run.type("y");
  await offered("Run this in t1?  production\n\n  second\n\n  It works on a production machine.");
  expect(await Bun.file(written).text()).toBe("first\n");
  run.type("n");
  await run.shows("Why not?");
  run.type("\r");
  expect(await run.child.exited).toBe(0);
});

test("inside ssh no folder is free, whether the terminal is there or the line goes there", async () => {
  await settings(true, { host: "alpha", name: "web1" });
  await mkdir(join(project.folder, "build"));
  const remove = `rm -rf ${project.folder}/build`;
  const results = await alone([
    opened(sshTo("cat")),
    typed(`${remove}\n`),
    opened(),
    typed(`ssh -F ${sshd.config} alpha\n${remove}\n`, "t2"),
  ]);
  expect(results[1]).toContain("so it did not run.");
  expect(results[3]).toContain("so it did not run.");
  expect(existsSync(join(project.folder, "build"))).toBe(true);
});
