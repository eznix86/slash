import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { procProcesses } from "~/support/proc.ts";
import { RUNS } from "~/support/shell-processes.ts";

let proc: string;

beforeEach(async () => void (proc = await mkdtemp(join(tmpdir(), "proc-"))));
afterEach(() => rm(proc, { recursive: true, force: true }));

async function write(pid: number, stat: string, cmdline: string) {
  await Bun.write(join(proc, String(pid), "stat"), stat);
  await Bun.write(join(proc, String(pid), "cmdline"), cmdline);
}

test("processes are read from procfs, whatever their names hold, and ended ones are left out", async () => {
  await write(7, "7 (a) R) S 1 6 5 34816 6 0\n", "python3\0-c\0a\nb\0");
  await write(8, "8 (gone) Z 1 8 8 0 -1 0\n", "");
  await write(9, "9 (kthreadd) S 0 0 0 0 -1 0\n", "");
  expect(procProcesses(proc).sort((one, other) => one.pid - other.pid)).toEqual([
    { pid: 7, parent: 1, group: 6, session: 5, terminal: 34816, foreground: 6, command: "python3 -c a b" },
    { pid: 9, parent: 0, group: 0, session: 0, terminal: 0, foreground: -1, command: "[kthreadd]" },
  ]);
});

test.skipIf(process.platform !== "linux")("a process that ended and is not reaped does not run", async () => {
  const parent = Bun.spawn(["/bin/sh", "-c", `sleep 0 & echo $!; exec sleep 5`], { stdout: "pipe" });
  const reader = parent.stdout.getReader();
  const zombie = Number(new TextDecoder().decode((await reader.read()).value));
  const stat = () => Bun.file(`/proc/${zombie}/stat`).text();
  while (!(await stat()).includes(") Z ")) await Bun.sleep(5);
  const asked = Bun.spawnSync(["/bin/sh", "-c", `${RUNS}\nruns ${zombie} || echo ended; runs $$ && echo runs`]);
  parent.kill("SIGKILL");
  expect(asked.stdout.toString()).toBe("ended\nruns\n");
});
