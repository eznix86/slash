import { afterEach, beforeEach, expect, test } from "bun:test";
import { chmod, lstat, mkdir, mkdtemp, rm, stat, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openMemoryFile } from "~/memory/store.ts";

let directory: string;
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "memory-"));
});
afterEach(() => rm(directory, { recursive: true, force: true }));

test("notes added at the same time are all kept, in a private file", async () => {
  const texts = Array.from({ length: 12 }, (_, index) => `fact ${index}`);
  await Promise.all(texts.map((text) => openMemoryFile(directory).change({ kind: "add", text })));
  const notes = await openMemoryFile(directory).notes();
  expect(notes.map((note) => note.text).sort()).toEqual(texts.sort());
  expect((await stat(join(directory, "memory.md"))).mode & 0o777).toBe(0o600);
});

test("a file that is not text is named and never overwritten", async () => {
  const path = join(directory, "memory.md");
  await Bun.write(path, new Uint8Array([0x2d, 0x20, 0xff, 0x0a]));
  const memory = openMemoryFile(directory);
  await expect(memory.notes()).rejects.toThrow("memory.md is not valid UTF-8");
  await expect(memory.change({ kind: "add", text: "one" })).rejects.toThrow("not valid UTF-8");
  expect(await Bun.file(path).bytes()).toEqual(new Uint8Array([0x2d, 0x20, 0xff, 0x0a]));
});

test("a linked file stays a link", async () => {
  const kept = join(directory, "kept.md");
  await Bun.write(kept, "- one\n");
  await symlink(kept, join(directory, "memory.md"));
  await openMemoryFile(directory).change({ kind: "add", text: "two" });
  expect(await Bun.file(kept).text()).toStartWith("- one\n- two (");
});

test("a link to a file that is not there yet stays a link and the file is written", async () => {
  const target = join(directory, "later.md");
  await symlink("later.md", join(directory, "memory.md"));
  await openMemoryFile(directory).change({ kind: "add", text: "one" });

  expect((await lstat(join(directory, "memory.md"))).isSymbolicLink()).toBe(true);
  expect(await Bun.file(target).text()).toStartWith("- one (");
});

test("a link into a folder that is not there is an error and stays a link", async () => {
  await symlink(join(directory, "gone", "kept.md"), join(directory, "memory.md"));

  await expect(openMemoryFile(directory).change({ kind: "add", text: "one" })).rejects.toThrow("ENOENT");
  expect((await lstat(join(directory, "memory.md"))).isSymbolicLink()).toBe(true);
});

test("the byte order mark and the mode of a file stay", async () => {
  const path = join(directory, "memory.md");
  await Bun.write(path, "\ufeff# Head\n- one\r\n- two\n");
  await chmod(path, 0o644);
  await openMemoryFile(directory).change({ kind: "add", text: "three" });

  expect(new TextDecoder("utf-8", { ignoreBOM: true }).decode(await Bun.file(path).bytes())).toMatch(
    /^\ufeff# Head\n- one\r\n- two\n- three \(.*\)\n$/,
  );
  expect((await stat(path)).mode & 0o777).toBe(0o644);
});

test("two folders that link to one file lose no note", async () => {
  const folders = [join(directory, "a"), join(directory, "b")];
  await Bun.write(join(directory, "kept.md"), "");
  for (const folder of folders) {
    await mkdir(folder);
    await symlink(join(directory, "kept.md"), join(folder, "memory.md"));
  }
  const texts = Array.from({ length: 20 }, (_, index) => `fact ${index}`);
  await Promise.all(texts.map((text, index) => openMemoryFile(folders[index % 2]!).change({ kind: "add", text })));

  const notes = await openMemoryFile(folders[0]!).notes();
  expect(notes.map((note) => note.text).sort()).toEqual(texts.sort());
});
