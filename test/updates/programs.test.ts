import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { identifyProgram, keepProgram, programForHosts } from "~/updates/programs.ts";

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

const kept = () => readdir(join(root, "programs")).then((names) => names.sort());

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

test("the two newest kept programs stay, and always the one just kept", async () => {
  for (const version of ["0.1.0", "0.2.0", "0.3.0"]) await keepProgram(root, path, version);
  expect(await kept()).toEqual(["0.2.0", "0.3.0"]);
  await keepProgram(root, path, "0.0.1");
  expect(await kept()).toEqual(["0.0.1", "0.3.0"]);
  await keepProgram(root, path, "0.0.1");
  expect(await kept()).toEqual(["0.0.1", "0.3.0"]);
});
