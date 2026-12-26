import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { holdSocket, openTaskStore } from "~/tasks/store.ts";

let directory: string;
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "pi-tasks-"));
});
afterEach(() => rm(directory, { recursive: true, force: true }));

const details = () => ({ session: directory, folder: "/f", title: "t", startedAt: 1, socket: "ab.sock" });
const ids = () =>
  openTaskStore({ directory })
    .list()
    .map((record) => record.id);

test("a task is alive while its owner holds it", () => {
  const store = openTaskStore({ directory });
  const task = store.create(details());
  expect(store.isAlive(task.id)).toBe(true);
  expect(store.remove(task.id)).toBe(false);
  task[Symbol.dispose]();
  expect(store.isAlive(task.id)).toBe(false);
  expect(store.remove(task.id)).toBe(true);
  expect(ids()).toEqual([]);
});

test("the newest 50 ended tasks are kept, and running ones besides them", () => {
  const store = openTaskStore({ directory });
  using running = store.create(details());
  for (let count = 0; count < 52; count++) {
    using task = store.create(details());
    task.end({ kind: "finished", at: 2 });
  }
  expect(ids()).toHaveLength(51);
  expect(ids()).toContain(running.id);
  expect(ids()).not.toContain(running.id + 2);
});

test("a damaged record and one whose session is gone are not shown, and no number is taken over", async () => {
  const store = openTaskStore({ directory });
  const gone = join(directory, "session");
  await mkdir(gone);
  store.create({ ...details(), session: gone })[Symbol.dispose]();
  await writeFile(join(directory, "_tasks", "2.json"), "{");
  await writeFile(join(directory, "_tasks", "3.json"), '{"id":3}');
  await writeFile(join(directory, "_tasks", "4.json"), JSON.stringify({ id: 4, ...details(), socket: "../a.sock" }));
  store.create(details())[Symbol.dispose]();
  await rm(gone, { recursive: true });
  expect(ids()).toEqual([5]);
});

test("old sockets and half-written files that no task owns are cleared away", async () => {
  const store = openTaskStore({ directory });
  const file = (name: string) => join(directory, "_tasks", name);
  const old = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);
  async function left(name: string, at = old) {
    await writeFile(file(name), "");
    await utimes(file(name), at, at);
  }
  await Promise.all(
    ["dead.sock", "killed.sock.lock", "1.json.x.tmp", "held.sock", "ab.sock"].map((name) => left(name)),
  );
  await Promise.all(["new.sock", "2.json.y.tmp"].map((name) => left(name, new Date())));
  using _held = holdSocket(file("held.sock"));

  store.create(details())[Symbol.dispose]();

  expect(["dead.sock", "killed.sock.lock", "1.json.x.tmp"].filter((name) => existsSync(file(name)))).toEqual([]);
  const kept = ["held.sock", "ab.sock", "new.sock", "2.json.y.tmp"];
  expect(kept.filter((name) => existsSync(file(name)))).toEqual(kept);
});
