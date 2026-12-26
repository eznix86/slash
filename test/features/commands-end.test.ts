import { afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import { join } from "node:path";
import { createProject } from "~test/support/project.ts";

setDefaultTimeout(30_000);

let project: Awaited<ReturnType<typeof createProject>>;
const started: number[] = [];
beforeEach(async () => {
  project = await createProject();
});
afterEach(async () => {
  for (const pid of started.splice(0)) if (isAlive(pid)) process.kill(pid, "SIGKILL");
  await project.remove();
});

function isAlive(pid: number) {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
}

async function until<T>(read: () => Promise<T | undefined> | T | undefined, milliseconds = 10_000) {
  const deadline = performance.now() + milliseconds;
  for (;;) {
    const value = await read();
    if (value !== undefined) return value;
    if (performance.now() > deadline) throw new Error("Gave up waiting");
    await Bun.sleep(10);
  }
}

async function commandPids() {
  const pids = await until(async () => {
    const file = Bun.file(join(project.folder, "pids"));
    const lines = (await file.exists()) ? (await file.text()).trim().split("\n") : [];
    return lines.length === 2 ? lines.map(Number) : undefined;
  });
  started.push(...pids);
  return pids;
}

async function runningCommand(script: string) {
  const child = project.start(script, ["go"]);
  started.push(child.pid);
  return { child, pids: await commandPids() };
}

const allEnd = (pids: number[]) => until(() => (pids.some(isAlive) ? undefined : true), 2000);

test.each(["SIGTERM", "SIGHUP", "SIGQUIT"] as const)("%s ends the running command and its children", async (signal) => {
  const { child, pids } = await runningCommand("sleeping");
  child.kill(signal);
  await child.exited;
  expect(child.signalCode).toBe(signal);
  await allEnd(pids);
});

test("a second ctrl+c ends the running command and its children", async () => {
  const { child, pids } = await runningCommand("sleeping");
  child.kill("SIGINT");
  Bun.sleepSync(1);
  child.kill("SIGINT");
  await child.exited;
  await allEnd(pids);
});

test("a command that ignores SIGTERM is killed, and the exit is not held up", async () => {
  const { child, pids } = await runningCommand("stubborn");
  const asked = performance.now();
  child.kill("SIGTERM");
  await child.exited;
  expect(performance.now() - asked).toBeLessThan(1500);
  expect(child.signalCode).toBe("SIGTERM");
  await allEnd(pids);
});

test("a command gets SIGTERM and time to leave before SIGKILL", async () => {
  const { child, pids } = await runningCommand("polite");
  child.kill("SIGTERM");
  await child.exited;
  await allEnd(pids);
  expect(await Bun.file(join(project.folder, "asked")).text()).toBe("asked\n");
});

test("closing the terminal ends the running command and its children", async () => {
  let screen = "";
  const child = Bun.spawn([...project.command, "go"], {
    cwd: project.folder,
    env: project.env("sleeping"),
    terminal: { cols: 120, rows: 40, data: (_terminal, chunk) => void (screen += chunk.toString()) },
  });
  started.push(child.pid);
  const pids = await commandPids();
  child.terminal!.close();
  await child.exited;
  expect(child.signalCode).toBe("SIGHUP");
  await allEnd(pids);
});
