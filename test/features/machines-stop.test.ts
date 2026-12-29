import { restoreEnv } from "~test/support/restore-env.ts";
import { afterAll, afterEach, beforeAll, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import { readFile, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { createProject } from "~test/support/project.ts";
import { startSshd } from "~test/support/sshd.ts";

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
beforeEach(async () => {
  project = await createProject({ command: [process.execPath, cli] });
  await project.save({ asksBeforeRisky: false });
});
afterEach(() => project.remove());

const save = () =>
  writeFile(
    join(project.home, "machines.json"),
    JSON.stringify({ machines: [{ host: "alpha", name: "web1", folder: project.root }] }),
  );

test.each(["SIGINT", "SIGTERM", "SIGKILL"] as const)(
  "%s to the program ends its command on the machine",
  async (signal) => {
    await save();
    const command = "echo $$ > pids; sleep 60 & echo $! >> pids; wait";
    const child = Bun.spawn([...project.command, "go"], {
      cwd: project.folder,
      env: { ...project.env("report"), FAUX_CALLS: JSON.stringify([[["bash", { machine: "web1", command }]]]) },
      stdin: "ignore",
      stdout: "ignore",
      stderr: "ignore",
    });
    let pids: number[] = [];
    while (pids.length < 2) {
      await Bun.sleep(20);
      const text = await readFile(join(project.root, "pids"), "utf8").catch(() => "");
      pids = text.split("\n").filter(Boolean).map(Number);
    }
    const clients = Bun.spawnSync(["ps", "-axo", "ppid=,command="]).stdout.toString().split("\n");
    const own = clients.find((line) => line.trim().startsWith(`${child.pid} ssh `))!;
    const socket = /ControlPath=(\S+)/.exec(own)![1]!;
    child.kill(signal);
    await child.exited;
    const isAlive = (pid: number) => {
      try {
        return process.kill(pid, 0);
      } catch {
        return false;
      }
    };
    const deadline = Date.now() + 5000;
    while (pids.some(isAlive) && Date.now() < deadline) await Bun.sleep(20);
    expect(pids.filter(isAlive)).toEqual([]);
    const isLeft = await stat(socket).then(
      () => true,
      () => false,
    );
    expect(isLeft).toBe(signal === "SIGKILL");
    if (isLeft) Bun.spawnSync(["ssh", "-S", socket, "-O", "exit", "alpha"]);
    await rm(dirname(socket), { recursive: true, force: true });
  },
);

test("an endless background command ends on the machine when the run ends", async () => {
  await save();
  const command = "echo $$ > pids; sleep 60 & echo $! >> pids; wait";
  const wait = "for i in $(seq 200); do [ $(cat ../pids 2>/dev/null | wc -l) -ge 2 ] && break; sleep 0.05; done";
  const calls = [
    [["bash", { machine: "web1", command, background: true, endless: true }]],
    [["bash", { command: wait }]],
  ];
  const run = Bun.spawn([...project.command, "go"], {
    cwd: project.folder,
    env: { ...project.env("report"), FAUX_CALLS: JSON.stringify(calls) },
    stdout: "ignore",
    stderr: "ignore",
  });
  expect(await run.exited).toBe(0);
  const pids = (await readFile(join(project.root, "pids"), "utf8")).split("\n").filter(Boolean).map(Number);
  const isAlive = (pid: number) => {
    try {
      return process.kill(pid, 0);
    } catch {
      return false;
    }
  };
  const deadline = Date.now() + 5000;
  while (pids.some(isAlive) && Date.now() < deadline) await Bun.sleep(20);
  expect(pids).toHaveLength(2);
  expect(pids.filter(isAlive)).toEqual([]);
});
