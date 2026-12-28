import { expect, setDefaultTimeout, test } from "bun:test";
import { mkdir, symlink } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { doing, useAgentTasks } from "~test/support/agent-tasks.ts";

setDefaultTimeout(30_000);
const { project, ran } = useAgentTasks();
const MISSING = "slash uses ssh to reach other computers, and it is not installed here";

async function withoutSsh() {
  const folder = join(project().home, "programs");
  await mkdir(folder, { recursive: true });
  for (const name of ["bash", "sh", "env", "git", "ls", "cat", "uname", "ps"]) {
    const found = Bun.which(name);
    if (found) await symlink(found, join(folder, name));
  }
  return { PATH: folder };
}

test("without ssh, adding a machine says how to get it and saves nothing", async () => {
  const { stderr, exitCode } = await ran(["machines", "add", "web1"], await withoutSsh());
  expect(exitCode).toBe(1);
  expect(stderr).toContain(MISSING);
  expect(existsSync(join(project().home, "machines.json"))).toBe(false);
});

test("without ssh, the agent is told so, and its work on this computer goes on", async () => {
  await Bun.write(join(project().home, "machines.json"), JSON.stringify({ machines: [{ host: "web1" }] }));
  const calls = doing(["bash", { command: "uptime", machine: "web1" }], ["bash", { command: "echo local work" }]);
  const { stdout, exitCode } = await ran([calls], await withoutSsh());
  expect(exitCode).toBe(0);
  expect(stdout).toContain(MISSING);
  expect(stdout).toContain("local work");
});
