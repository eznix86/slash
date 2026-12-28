import { afterEach, expect, test } from "bun:test";
import { join } from "node:path";
import { until } from "~test/support/background.ts";

const HOLDER = join(import.meta.dir, "..", "support", "sandbox-holder.ts");
const WITHIN_MS = 30_000;
const onMac = test.skipIf(process.platform !== "darwin");

type Row = { pid: number; parent: number; command: string };

function processes(): Row[] {
  const { stdout } = Bun.spawnSync(["ps", "-Ao", "pid=,ppid=,command="]);
  return stdout
    .toString()
    .split("\n")
    .flatMap((line) => {
      const [, pid, parent, command] = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line) ?? [];
      return pid && parent && command ? [{ pid: Number(pid), parent: Number(parent), command }] : [];
    });
}

function helpersOf(pid: number) {
  const all = processes();
  const below = (parent: number): Row[] =>
    all.filter((row) => row.parent === parent).flatMap((row) => [row, ...below(row.pid)]);
  return below(pid).filter(({ command }) => command.includes("_SBX"));
}

let holder: Bun.Subprocess<"pipe", "pipe", "inherit"> | undefined;
afterEach(() => holder?.kill("SIGKILL"));

async function holding() {
  const child = Bun.spawn([process.execPath, HOLDER], { stdin: "pipe", stdout: "pipe", stderr: "inherit" });
  holder = child;
  const reader = child.stdout.getReader();
  const said = async () => new TextDecoder().decode((await reader.read()).value).trim();
  expect(await said()).toBe("ready");
  const helpers = helpersOf(child.pid);
  expect(helpers.some(({ command }) => command.startsWith("log stream"))).toBe(true);
  const areGone = () => {
    const left = new Set(processes().map(({ pid }) => pid));
    return helpers.every(({ pid }) => !left.has(pid)) || undefined;
  };
  return { child, said, helpers, areGone };
}

onMac(
  "the log helper ends when slash is killed",
  async () => {
    const { child, areGone } = await holding();
    child.kill("SIGKILL");
    await until(areGone, WITHIN_MS);
  },
  60_000,
);

onMac(
  "the log helper ends when the sandbox stops, while slash goes on",
  async () => {
    const { child, said, areGone } = await holding();
    child.stdin.write("stop\n");
    child.stdin.flush();
    expect(await said()).toBe("done");
    await until(areGone, WITHIN_MS);
    expect(child.exitCode).toBeNull();
  },
  60_000,
);

onMac(
  "after Ctrl+C, nothing of the log helper outlives slash",
  async () => {
    const { child, said, helpers, areGone } = await holding();
    for (const pid of [child.pid, ...helpers.map(({ pid }) => pid)]) process.kill(pid, "SIGINT");
    expect(await said()).toBe("interrupted");
    child.kill("SIGKILL");
    await until(areGone, WITHIN_MS);
  },
  60_000,
);
