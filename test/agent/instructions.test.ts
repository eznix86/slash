import { afterEach, beforeEach, expect, test } from "bun:test";
import { chmod, mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { instructionFiles } from "~/agent/instructions.ts";

let root: string;
let cwd: string;
let homeFile: string;
let warnings: string[];

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), "pi-durable-")));
  cwd = join(root, "repo", "a", "b");
  homeFile = join(root, "home", "AGENTS.md");
  warnings = [];
  await mkdir(cwd, { recursive: true });
  await mkdir(join(root, "home"));
});
afterEach(() => rm(root, { recursive: true, force: true }));

const load = () => instructionFiles({ homeFile, warn: (message) => warnings.push(message) });
const paths = (text = "") => [...text.matchAll(/<file path="(.*)">/g)].map((match) => match[1]);
const project = () => join(cwd, "AGENTS.md");

test("the home file comes first, then each folder from the repository root down to cwd", async () => {
  await mkdir(join(root, "repo", ".git"));
  for (const folder of ["", "repo", "repo/a", "repo/a/b"]) {
    await writeFile(join(root, folder, "AGENTS.md"), `rules of ${folder}\n`);
  }
  await writeFile(homeFile, "home rules\n");
  const text = await load()(cwd);
  expect(paths(text)).toEqual([
    homeFile,
    join(root, "repo", "AGENTS.md"),
    join(root, "repo", "a", "AGENTS.md"),
    project(),
  ]);
  expect(text).toStartWith("Later files are more specific and win.");
  expect(text).toContain(`<file path="${project()}">\nrules of repo/a/b\n</file>`);
});

test("a .git file marks the repository root too", async () => {
  await writeFile(join(root, "repo", "a", ".git"), "gitdir: elsewhere\n");
  await writeFile(join(root, "repo", "AGENTS.md"), "above\n");
  await writeFile(join(root, "repo", "a", "AGENTS.md"), "root\n");
  expect(paths(await load()(cwd))).toEqual([join(root, "repo", "a", "AGENTS.md")]);
});

test("without a repository only the current folder is read", async () => {
  await writeFile(join(root, "repo", "a", "AGENTS.md"), "above\n");
  await writeFile(project(), "here\n");
  expect(paths(await load()(cwd))).toEqual([project()]);
});

test("missing and empty files and CLAUDE.md add nothing and warn nothing", async () => {
  await writeFile(homeFile, " \n");
  await writeFile(join(cwd, "CLAUDE.md"), "not for this program\n");
  expect(await load()(cwd)).toBeUndefined();
  expect(await Bun.file(project()).exists()).toBe(false);
  expect(warnings).toEqual([]);
});

test("a file reached twice through a link is given once", async () => {
  await writeFile(project(), "once\n");
  await symlink(project(), homeFile);
  expect(paths(await load()(cwd))).toEqual([homeFile]);
  expect(paths(await load()(join(root, "home")))).toEqual([homeFile]);
});

test.each([
  ["a folder", () => mkdir(project()), "it is not a file"],
  ["a broken link", () => symlink(join(root, "gone"), project()), "the link is broken"],
  [
    "a file without permission",
    async () => {
      await writeFile(project(), "secret\n");
      await chmod(project(), 0o000);
    },
    "permission denied",
  ],
  ["bytes that are not UTF-8", () => writeFile(project(), new Uint8Array([0x61, 0xff, 0x0a])), "not valid UTF-8"],
])("%s warns once with its path, and the other files are used", async (_name, make, reason) => {
  await writeFile(homeFile, "home rules\n");
  await make();
  const instructions = load();
  expect(paths(await instructions(cwd))).toEqual([homeFile]);
  await instructions(cwd);
  expect(warnings).toHaveLength(1);
  expect(warnings[0]).toContain(project());
  expect(warnings[0]).toContain(reason);
});

test("a file over 100 KB gives the whole lines of its first 100 KB and says so once", async () => {
  const line = `${"é".repeat(499)}x\n`;
  await writeFile(project(), line.repeat(200));
  const instructions = load();
  const text = (await instructions(cwd)) ?? "";
  await instructions(cwd);
  const whole = Math.floor((100 * 1024) / Buffer.byteLength(line));
  expect(text).toContain(`">\n${line.repeat(whole)}</file>`);
  expect(warnings).toEqual([`${project()} is larger than 100 KB. Only the whole lines of its first 100 KB are used`]);
});

test("a file of exactly 100 KB is used whole, without a warning", async () => {
  await writeFile(project(), "a".repeat(100 * 1024));
  expect(await load()(cwd)).toContain("a".repeat(100 * 1024));
  expect(warnings).toEqual([]);
});
