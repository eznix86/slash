import { afterEach, expect, test } from "bun:test";
import { join } from "node:path";
import { createProject } from "~test/support/project.ts";

let project: Awaited<ReturnType<typeof createProject>>;
afterEach(() => project.remove());

const cli = join(import.meta.dir, "..", "support", "hostile-list-cli.ts");

test.each(["providers", "models"])("the plain list of %s is cleaned", async (command) => {
  project = await createProject({ command: [process.execPath, cli] });

  const { stdout, exitCode } = await project.run("report", [command]);

  expect(exitCode).toBe(0);
  expect(stdout).toContain("provider.");
  expect(stdout).not.toContain("owned");
  expect(stdout).not.toMatch(/[^\P{Cc}\n\t]/u);
});
