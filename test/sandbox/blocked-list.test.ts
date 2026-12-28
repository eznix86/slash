import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { blockedList } from "~/sandbox/blocked-list.ts";

let folder: string;
beforeEach(async () => (folder = await mkdtemp(join(tmpdir(), "slash-blocked-"))));
afterEach(() => rm(folder, { recursive: true, force: true }));

const site = (place: string, command = "curl") => ({ kind: "connect" as const, place, command });

test("a place is one entry that counts, with the newest command redacted, in a file of the user only", async () => {
  const list = blockedList(folder);
  expect(await list.add(site("a.test", "curl one"), 1000)).toBe(true);
  expect(await list.add(site("a.test", "TOKEN=abc123def curl two"), 2000)).toBe(false);
  expect((await list.load()).entries).toEqual([
    { kind: "connect", place: "a.test", command: "TOKEN=<hidden> curl two", count: 2, first: 1000, last: 2000 },
  ]);
  expect((await stat(join(folder, "blocked.json"))).mode & 0o777).toBe(0o600);
});

test("the oldest entries go after a hundred", async () => {
  const list = blockedList(folder);
  for (let at = 0; at <= 100; at++) await list.add(site(`${at}.test`), at);
  const places = (await list.load()).entries.map(({ place }) => place);
  expect(places).toHaveLength(100);
  expect(places).not.toContain("0.test");
});

test("two processes that write at once lose nothing", async () => {
  const script = `import { blockedList } from "~/sandbox/blocked-list.ts";
    const [folder, name] = process.argv.slice(1);
    for (let at = 0; at < 20; at++) await blockedList(folder).add({ kind: "connect", place: name + at, command: "c" });`;
  const writer = (name: string) =>
    Bun.spawn([process.execPath, "-e", script, folder, name], { cwd: import.meta.dir, stderr: "inherit" }).exited;
  expect(await Promise.all([writer("a"), writer("b")])).toEqual([0, 0]);
  expect((await blockedList(folder).load()).entries).toHaveLength(40);
});

test("a damaged list is named and not written over", async () => {
  await Bun.write(join(folder, "blocked.json"), "{");
  const list = blockedList(folder);
  expect((await list.load()).damaged).toContain("blocked.json is damaged");
  await expect(list.add(site("a.test"))).rejects.toThrow("damaged");
  expect(await Bun.file(join(folder, "blocked.json")).text()).toBe("{");
});

test("a path stays unchecked until the system reports it once", async () => {
  const list = blockedList(folder);
  const file = { kind: "write" as const, place: "/srv/a", command: "c" };
  await list.add({ ...file, unchecked: true });
  expect((await list.load()).entries[0]!.unchecked).toBe(true);
  await list.add(file);
  await list.add({ ...file, unchecked: true });
  expect((await list.load()).entries[0]).not.toHaveProperty("unchecked");
});
