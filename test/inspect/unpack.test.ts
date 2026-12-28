import { scanned } from "~/inspect/scan.ts";
import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import { unpack } from "~/inspect/unpack.ts";
import { type Member, tarball } from "~test/support/registry.ts";

let folder = "";

beforeEach(async () => (folder = await mkdtemp(join(tmpdir(), "slash-unpack-"))));
afterEach(() => rm(folder, { recursive: true, force: true }));

const into = () => join(folder, "out");
const unpacked = (members: Member[], most?: number) => unpack(tarball(members), into(), most);

test("files land below the folder without the first part of their path", async () => {
  await unpacked([{ path: "package/lib/a.js", body: "1" }]);
  expect(await Bun.file(join(into(), "lib", "a.js")).text()).toBe("1");
});

test.each([
  ["a symbolic link", { path: "package/a", type: "2", link: "/etc/hosts" }, "link"],
  ["a hard link", { path: "package/a", type: "1", link: "package/b" }, "link"],
  ["a path that climbs out", { path: "package/../../escaped", body: "x" }, "outside itself"],
  ["an absolute path", { path: "/tmp/escaped", body: "x" }, "outside itself"],
])("an archive with %s is refused", async (_name, member, says) => {
  await expect(unpacked([member])).rejects.toThrow(says);
  expect(existsSync(join(folder, "escaped"))).toBe(false);
});

const file = (path: string) => ({ path, body: "x" });
const pax = (records: string) => ({ path: "PaxHeader", type: "x", body: records });

test.each([
  ["a dot part", [file("package/./a")], "cannot be read the way npm reads it"],
  ["an empty part", [file("package//a")], "cannot be read the way npm reads it"],
  ["a name twice", [file("package/a"), file("package/a")], "the same name twice"],
  ["a name twice but for its case", [file("package/a.js"), file("package/A.js")], "the same name twice"],
  ["a size in a pax header", [pax("9 size=1\n"), file("package/a")], "cannot be read the way npm reads it"],
  ["two paths in pax headers", [pax("18 path=package/b\n18 path=package/c\n"), file("package/a")], "npm reads it"],
  [
    "two names for one entry",
    [pax("18 path=package/b\n"), pax("18 path=package/c\n"), file("package/a")],
    "npm reads it",
  ],
])("an archive with %s is refused", async (_name, members, says) => {
  await expect(unpacked(members)).rejects.toThrow(says);
});

const bytes = (members: Member[]) => gunzipSync(tarball(members));

test("an archive with a wrong header checksum is refused", async () => {
  const tar = bytes([file("package/a")]);
  tar[0] = "q".charCodeAt(0);
  await expect(unpack(gzipSync(tar), into())).rejects.toThrow("the archive is broken");
});

test("entries behind an empty block, which npm would still read, are refused", async () => {
  const [first, second] = [bytes([file("package/a")]), bytes([file("package/hidden.js")])];
  const tar = Buffer.concat([first.subarray(0, -512), second]);
  await expect(unpack(gzipSync(tar), into())).rejects.toThrow("the archive is broken");
});

test("a small archive that unpacks to too much is refused", async () => {
  await expect(unpacked([{ path: "package/big", body: Buffer.alloc(4 * 1024 * 1024) }], 1024 * 1024)).rejects.toThrow(
    "unpacks to over 1 MB",
  );
});

test("unpacking stops at its time limit", async () => {
  const packed = tarball([{ path: "package/a", body: "a" }]);
  const limits = { signal: new AbortController().signal, withinMs: 0 };
  const into = join(tmpdir(), "slash-never-unpacked");
  await expect(scanned({ kind: "unpack", packed, into }, limits)).rejects.toThrow("it took too long to scan");
});
