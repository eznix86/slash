import { expect, test } from "bun:test";
import { realpathSync } from "node:fs";
import { mkdir, mkdtempDisposable, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { blockedFiles } from "~/sandbox/blocked.ts";
import { rulesFor } from "~/sandbox/rules.ts";

const home = "/nowhere/someone";
const rules = rulesFor({ project: `${home}/app`, slashHome: `${home}/.slash`, home, platform: "linux" });
const found = (output: string, violations: string[] = []) =>
  blockedFiles({ violations, output, cwd: `${home}/app`, rules });

test.each([
  ["/bin/sh: 1: cannot create /srv/a/out: Read-only file system", "/srv/a/out"],
  ["touch: cannot touch '../other/x': Read-only file system", `${home}/other/x`],
  ["cp: cannot create regular file '/srv/a b/x': Read-only file system", "/srv/a b/x"],
  ["/bin/bash: line 1: /srv/a/out: Operation not permitted", "/srv/a/out"],
])("a write that the shell names is found: %s", (line, path) => {
  expect(found(line)).toEqual([{ path, access: "write", unchecked: true }]);
});

test("a secret that could not be read is found, and another refusal is not ours", () => {
  expect(found(`cat: ${home}/.ssh/id_ed25519: Permission denied`)).toEqual([
    { path: `${home}/.ssh/id_ed25519`, access: "read", unchecked: true },
  ]);
  expect(found("cat: /etc/shadow: Permission denied")).toEqual([]);
  expect(found(`sh: ${home}/app/locked: Permission denied`)).toEqual([]);
});

test("a path that no yes can open is not asked about", () => {
  expect(found(`sh: ${home}/.bashrc: Read-only file system`)).toEqual([]);
  expect(found(`error: could not write ${home}/app/.git/hooks/pre-push: Operation not permitted`)).toEqual([]);
});

test("what the system reports counts before the output, and a silent read of a key is left out", () => {
  const violations = [
    "git(1) deny(1) file-write-create /srv/bare/objects/tmp",
    `ssh(2) deny(1) file-read-data ${home}/.ssh/id_rsa`,
  ];
  expect(found("error: unable to create temporary object directory", violations)).toEqual([
    { path: "/srv/bare/objects/tmp", access: "write" },
  ]);
});

test("in the home folder itself only temporary folders and caches can be written", () => {
  const inHome = rulesFor({ project: home, slashHome: `${home}/.slash`, home, platform: "linux" });
  expect(inHome.filesystem.allowWrite).not.toContain(home);
  expect(inHome.filesystem.allowWrite).toContain(`${home}/.cache`);
});

test("a slash home that a command could write is closed as a whole, so that no file of it is made up", () => {
  const rulesIn = (slashHome: string) => rulesFor({ project: undefined, slashHome, home, platform: "linux" });
  expect(rulesIn("/tmp/slash").filesystem.denyWrite).toContain("/tmp/slash");
  expect(rulesIn(`${home}/.slash`).filesystem.denyWrite).toEqual([]);
});

test.each(["auth.json", "search-keys.json"])("commands in the sandbox cannot read %s of slash", (file) => {
  expect(rules.filesystem.denyRead).toContain(`${home}/.slash/${file}`);
});

test("a write grant never opens a secret for reading, and a read grant never opens writing", () => {
  const key = `${home}/.ssh/id_ed25519`;
  const wanted = { project: undefined, slashHome: `${home}/.slash`, home, platform: "darwin" } as const;
  expect(rulesFor({ ...wanted, writes: [key] }).filesystem.allowRead).not.toContain(key);
  expect(rulesFor({ ...wanted, reads: [key] }).filesystem.allowWrite).not.toContain(key);
});

test("the slash home is never asked about, and a grant above it does not shut a job out", () => {
  expect(found(`cat: ${home}/.slash/auth.json: Permission denied`)).toEqual([]);
  expect(found(`sh: ${home}/.slash/settings.json: Read-only file system`)).toEqual([]);
  expect(found(`rm: cannot remove '${home}': Read-only file system`)).toEqual([]);
  const work = `${home}/.slash/copies/one/app`;
  const job = rulesFor({ project: work, slashHome: `${home}/.slash`, writes: [home], home, platform: "darwin" });
  expect(job.filesystem.allowWrite).toContain(work);
  expect(job.filesystem.allowWrite).not.toContain(home);
  expect(job.filesystem.denyWrite.filter((path) => !path.endsWith("/.slash/sandbox.json"))).toEqual([]);
});

test("a slash home in a temporary folder is shut around the folder of its job", async () => {
  await using place = await mkdtempDisposable(join(tmpdir(), "slash-rules-"));
  const work = join(place.path, "copies", "app");
  await mkdir(work, { recursive: true });
  await writeFile(join(place.path, "settings.json"), "{}");
  const job = rulesFor({ project: work, slashHome: place.path, home, platform: "darwin" });
  expect(job.filesystem.denyWrite).toContain(realpathSync(join(place.path, "settings.json")));
  expect(job.filesystem.denyWrite).not.toContain(realpathSync(place.path));
});

test("in a folder that is not where slash started, git settings and hooks cannot be written", async () => {
  await using place = await mkdtempDisposable(join(tmpdir(), "slash-rules-"));
  await mkdir(join(place.path, ".git"));
  await mkdir(join(place.path, "nested", ".git"), { recursive: true });
  const { denyWrite } = rulesFor({ project: place.path, slashHome: `${home}/.slash`, home }).filesystem;
  for (const folder of [place.path, join(place.path, "nested")]) {
    expect(denyWrite).toContain(join(folder, ".git", "config"));
    expect(denyWrite).toContain(join(folder, ".git", "hooks"));
  }
});
