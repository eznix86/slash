import { afterEach, beforeEach, expect, test } from "bun:test";
import { chmod, mkdir, mkdtemp, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { identifyProgram, keepProgram, keepRunningProgram, programForHosts } from "~/updates/programs.ts";

let root: string;
let path: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "pi-programs-"));
  path = join(root, "slash");
  await writeFile(path, "old");
});
afterEach(() => rm(root, { recursive: true, force: true }));

async function replace(text: string) {
  await writeFile(`${path}.new`, text);
  await rename(`${path}.new`, path);
}

const kept = () => readdir(join(root, "programs")).then((names) => names.filter((name) => name !== "locks").sort());
const copyOf = (version: string) => join(root, "programs", version, "slash");

test("hosts start from the running file until it is replaced, then from the kept copy", async () => {
  const running = identifyProgram(path);
  await keepProgram(root, path, "0.1.0");
  expect(programForHosts(running, root, "0.1.0")).toBe(path);
  await replace("new");
  const copy = programForHosts(running, root, "0.1.0");
  expect(copy).toBe(join(root, "programs", "0.1.0", "slash"));
  expect(await readFile(copy, "utf8")).toBe("old");
});

test("without a kept copy, hosts start from the path of the program", async () => {
  const running = identifyProgram(path);
  await replace("new");
  expect(programForHosts(running, root, "0.1.0")).toBe(path);
});

test("the note of Linux that a program was deleted is not part of its path", () => {
  expect(identifyProgram(`${path} (deleted)`).path).toBe(path);
});

test("the two newest kept programs stay", async () => {
  for (const version of ["0.1.0", "0.2.0", "0.3.0"]) await keepProgram(root, path, version);
  expect(await kept()).toEqual(["0.2.0", "0.3.0"]);
  await keepProgram(root, path, "0.3.0");
  expect(await kept()).toEqual(["0.2.0", "0.3.0"]);
  await keepProgram(root, path, "0.0.1");
  expect(await kept()).toEqual(["0.2.0", "0.3.0"]);
});

test("a program keeps itself as a link to the file that runs", async () => {
  using _held = keepRunningProgram(identifyProgram(path), root, "0.1.0");
  expect((await stat(copyOf("0.1.0"))).ino).toBe((await stat(path)).ino);
});

test("a version that something runs stays through any number of updates, and goes once nothing does", async () => {
  const held = keepRunningProgram(identifyProgram(path), root, "0.1.0-rc.1");
  for (const version of ["0.2.0", "0.3.0", "0.4.0"]) await keepProgram(root, path, version);
  expect(await kept()).toEqual(["0.1.0-rc.1", "0.3.0", "0.4.0"]);
  held[Symbol.dispose]();
  await keepProgram(root, path, "0.5.0");
  expect(await kept()).toEqual(["0.4.0", "0.5.0"]);
});

test("a program that was replaced before it could keep itself keeps nothing under its version", async () => {
  const running = identifyProgram(path);
  await replace("new");
  using _held = keepRunningProgram(running, root, "0.1.0");
  expect(await Bun.file(copyOf("0.1.0")).exists()).toBe(false);
});

test.skipIf(process.getuid?.() === 0)("when no link can be made, the program goes on without a copy", async () => {
  await mkdir(join(root, "programs", "0.1.0"), { recursive: true });
  await chmod(join(root, "programs", "0.1.0"), 0o555);
  using _held = keepRunningProgram(identifyProgram(path), root, "0.1.0");
  expect(await readdir(join(root, "programs", "0.1.0"))).toEqual([]);
  await chmod(join(root, "programs", "0.1.0"), 0o755);
});

test("a program that could not be kept leaves no temporary file", async () => {
  await mkdir(join(copyOf("0.1.0"), "in-the-way"), { recursive: true });
  await expect(keepProgram(root, path, "0.1.0")).rejects.toThrow();
  expect(await readdir(join(root, "programs", "0.1.0"))).toEqual(["slash"]);
});
