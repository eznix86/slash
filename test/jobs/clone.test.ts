import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test } from "bun:test";
import { cloneProject } from "~/jobs/clone.ts";

const REAL_CP = Bun.which("cp", { PATH: "/bin:/usr/bin" })!;
const PATH = process.env.PATH;
let root: string;
let original: string;
let copy: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "slash-clone-"));
  original = join(root, "app");
  copy = join(root, "copy");
  mkdirSync(join(original, ".git", "objects"), { recursive: true });
  writeFileSync(join(original, "kept.txt"), "kept");
});

afterEach(() => {
  process.env.PATH = PATH;
  rmSync(root, { recursive: true, force: true });
});

function copying({ complaint, times }: { complaint: string; times: number }) {
  const bin = join(root, "bin");
  mkdirSync(bin);
  const script = `#!/bin/sh
echo x >> '${root}/runs'
'${REAL_CP}' "$@"
[ $(wc -l < '${root}/runs') -gt ${times} ] && exit 0
printf '%s\\n' "${complaint}" >&2
exit 1
`;
  writeFileSync(join(bin, "cp"), script);
  chmodSync(join(bin, "cp"), 0o755);
  process.env.PATH = `${bin}:${PATH}`;
}

const runs = () => readFileSync(join(root, "runs"), "utf8").trim().split("\n").length;
const clone = () => cloneProject(original, copy, new AbortController().signal);
const vanished = (path: string) => `cp: ${join(original, path)}: No such file or directory`;

test("a lock that git removes while the project is copied does not stop the copy", async () => {
  copying({ complaint: vanished(".git/objects/maintenance.lock"), times: 9 });
  await clone();
  expect(readFileSync(join(copy, "kept.txt"), "utf8")).toBe("kept");
  expect(runs()).toBe(1);
});

test("an editor's own file that goes away is left out, also with the words of Linux", async () => {
  copying({ complaint: `cp: cannot stat '${join(original, ".notes.swp")}': No such file or directory`, times: 9 });
  await clone();
  expect(existsSync(join(copy, "kept.txt"))).toBe(true);
});

test("when git moves its objects during the copy, the copy is made again from the start", async () => {
  copying({ complaint: vanished(".git/objects/ab/cdef"), times: 1 });
  await clone();
  expect(runs()).toBe(2);
  expect(existsSync(join(copy, "app"))).toBe(false);
});

test("objects that keep going away give no copy", async () => {
  copying({ complaint: vanished(".git/objects/ab/cdef"), times: 9 });
  await expect(clone()).rejects.toThrow("No such file");
  expect(runs()).toBe(3);
});

test("another complaint, such as a full disk, gives no copy", async () => {
  const full = `cp: ${join(copy, "kept.txt")}: No space left on device`;
  copying({ complaint: `${vanished(".notes.swp")}\n${full}`, times: 9 });
  await expect(clone()).rejects.toThrow();
  expect(runs()).toBe(1);
});

test("a lock of git's own upkeep does not stay in the copy", async () => {
  writeFileSync(join(original, ".git", "objects", "maintenance.lock"), "");
  await clone();
  expect(existsSync(join(copy, ".git", "objects", "maintenance.lock"))).toBe(false);
});

test("a project that is gone gives no copy", async () => {
  rmSync(original, { recursive: true });
  await expect(clone()).rejects.toThrow("No such file");
});
