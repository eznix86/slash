import { afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import { symlink } from "node:fs/promises";
import { join } from "node:path";
import { createProject, finished } from "~test/support/project.ts";
import { startInTerminal } from "~test/support/terminal.ts";

setDefaultTimeout(20_000);
let project: Awaited<ReturnType<typeof createProject>>;
let env: Record<string, string>;
beforeEach(async () => {
  project = await createProject();
  await symlink(project.folder, join(project.root, "link"));
  await symlink(project.root, join(project.root, "me"));
  env = { HOME: join(project.root, "me") };
});
afterEach(() => project.remove());

test.each([
  ["a folder session", []],
  ["the global conversation", ["g"]],
])("tool rows of %s shorten paths, and the tools and commands keep them whole", async (_, words) => {
  const run = startInTerminal(project, [...words, "go"], { ...env, FAUX_SCRIPT: "paths" });
  expect(await run.child.exited).toBe(0);
  const shown = run.display();
  expect(shown).toContain("├ Wrote b.txt");
  expect(shown).toContain("├ Wrote ~/notes.txt");
  expect(shown).toContain("├ Read b.txt");
  expect(shown).toContain("├ Couldn't read /nowhere-at-all/x.txt · file not found");
  expect(shown).toContain(`└ Ran cat ${join(project.folder, "b.txt")}`);
  expect(shown).toContain(`Successfully wrote to ${join(project.folder, "b.txt")}`);
  expect(await Bun.file(join(project.folder, "b.txt")).text()).toBe("inside\n");
});

test("plain stderr follows the same rule", async () => {
  const child = Bun.spawn([...project.command, "go"], {
    cwd: project.folder,
    env: { ...project.env("paths"), ...env },
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  const { stderr, stdout, exitCode } = await finished(child);
  expect(exitCode).toBe(0);
  expect(stderr.split("\n").filter((line) => line.startsWith("tool "))).toEqual([
    "tool write b.txt",
    "tool write ~/notes.txt",
    "tool read b.txt",
    "tool read /nowhere-at-all/x.txt",
    `tool bash cat ${join(project.folder, "b.txt")}`,
  ]);
  expect(stdout).toContain(`Successfully wrote to ${join(project.root, "notes.txt")}`);
});
