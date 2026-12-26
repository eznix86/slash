import { expect, test } from "bun:test";
import { existsSync, symlinkSync } from "node:fs";
import { mkdir, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { copyDirectory, makeCopyDirectory, removeCopy, removeUnownedCopies } from "~/jobs/copies.ts";
import { openTaskStore } from "~/tasks/store.ts";
import { useRepository } from "~test/jobs/project.ts";

const { root, home } = useRepository();
const TWO_DAYS_AGO = () => new Date(Date.now() - 48 * 60 * 60 * 1000);

test.each(["..", ".", "", "../../app", "0000000", "0000000g", "00000000/..", "/tmp"])(
  "nothing is removed for the name %p",
  async (name) => {
    await mkdir(join(home(), "_copies"), { recursive: true });
    await writeFile(join(home(), "keep"), "");
    removeCopy(home(), name);
    expect(existsSync(join(home(), "keep"))).toBe(true);
    expect(() => copyDirectory(home(), name)).toThrow();
  },
);

test("a link in the place of a copy is not followed", async () => {
  const outside = join(root(), "outside");
  await mkdir(outside);
  await writeFile(join(outside, "keep"), "");
  await mkdir(join(home(), "_copies"));
  symlinkSync(outside, join(home(), "_copies", "00000000"));
  removeCopy(home(), "00000000");
  expect(existsSync(join(outside, "keep"))).toBe(true);
});

test("copies that no task owns go after a day, and no earlier", async () => {
  const [owned, old, young] = ["aaaaaaaa", "bbbbbbbb", "cccccccc"];
  for (const name of [owned, old, young]) makeCopyDirectory(home(), name!);
  for (const name of [owned, old]) await utimes(copyDirectory(home(), name!), TWO_DAYS_AGO(), TWO_DAYS_AGO());
  removeUnownedCopies(home(), new Set([owned!]));
  expect([owned, old, young].map((name) => existsSync(copyDirectory(home(), name!)))).toEqual([true, false, true]);
});

test("removing a task removes its copy", async () => {
  const store = openTaskStore({ directory: home() });
  makeCopyDirectory(home(), "aaaaaaaa");
  const task = store.create({
    session: home(),
    folder: home(),
    title: "t",
    startedAt: 0,
    socket: "a.sock",
    copy: "aaaaaaaa",
  });
  task.end({ kind: "stopped", at: 0 });
  task[Symbol.dispose]();
  expect(store.remove(task.id)).toBe(true);
  expect(existsSync(copyDirectory(home(), "aaaaaaaa"))).toBe(false);
});

test("a task record keeps its delivery when it ends", () => {
  const store = openTaskStore({ directory: home() });
  const delivery = { folder: "/app", changed: [{ path: "a", added: 1 }], conflicts: [], left: [] };
  const task = store.create({ session: home(), folder: home(), title: "t", startedAt: 0, socket: "a.sock" });
  task.deliver(delivery);
  task.end({ kind: "finished", at: 0 });
  task[Symbol.dispose]();
  expect(store.read(task.id)).toMatchObject({ delivery, end: { kind: "finished" } });
});
