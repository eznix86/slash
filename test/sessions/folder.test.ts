import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { folderName } from "~/sessions/folder.ts";
import { createProject } from "~test/support/project.ts";

let project: Awaited<ReturnType<typeof createProject>>;
beforeEach(async () => {
  project = await createProject();
});
afterEach(() => project.remove());

test("a folder is named after its path, lowercased, with one dash between words", () => {
  expect(folderName("/Users/ada/Projects/Personal/some-app")).toBe("users-ada-projects-personal-some-app");
  expect(folderName("/tmp/My  Project (v2)/")).toBe("tmp-my-project-v2");
});

async function twoFoldersWithOneName() {
  const dashed = join(project.root, "a", "b-c");
  const nested = join(project.root, "a", "b", "c");
  await mkdir(dashed, { recursive: true });
  await mkdir(nested, { recursive: true });
  return { dashed, nested, name: folderName(dashed) };
}

test("two folders with one name each keep and continue their own sessions", async () => {
  const { dashed, nested, name } = await twoFoldersWithOneName();
  expect((await project.run("report", ["one"], dashed)).stdout).toBe("small has seen 1: one\n");
  expect((await project.run("report", ["--new", "two"], nested)).stdout).toBe("small has seen 1: two\n");
  expect((await project.run("report", ["three"], dashed)).stdout).toBe("small has seen 2: three\n");
  expect((await project.run("report", ["four"], nested)).stdout).toBe("small has seen 2: four\n");
  expect(await Bun.file(join(project.home, name, "folder")).text()).toBe(dashed);
  expect(await Bun.file(join(project.home, `${name}-2`, "folder")).text()).toBe(nested);
}, 30_000);

test("first runs at the same time in two folders with one name each get their own directory", async () => {
  const { dashed, nested, name } = await twoFoldersWithOneName();
  const runs = await Promise.all([dashed, nested].map((cwd) => project.run("report", ["hello"], cwd)));
  expect(runs.map((run) => run.stdout)).toEqual(["small has seen 1: hello\n", "small has seen 1: hello\n"]);
  const owners = [name, `${name}-2`].map((directory) => Bun.file(join(project.home, directory, "folder")).text());
  expect((await Promise.all(owners)).sort()).toEqual([nested, dashed].sort());
});

test("what a killed first run left behind does not block the folder", async () => {
  const { dashed, name } = await twoFoldersWithOneName();
  await mkdir(join(project.home, name), { recursive: true });
  await Bun.write(join(project.home, name, "folder.1234.tmp"), "/half/writ");
  expect((await project.run("report", ["one"], dashed)).stdout).toBe("small has seen 1: one\n");
  expect(await Bun.file(join(project.home, name, "folder")).text()).toBe(dashed);
});
