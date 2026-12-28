import { expect, test } from "bun:test";
import { existsSync, symlinkSync } from "node:fs";
import { mkdir, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { taskRows } from "~/commands/tasks/task-rows.ts";
import { taskListPrompt } from "~/console/prompts/task-list.ts";
import { createPalette } from "~/console/rendering/palette.ts";
import { copyDirectory, makeCopyDirectory, removeCopy, removeUnownedCopies } from "~/jobs/copies.ts";
import { openTaskStore, type OwnedTask } from "~/tasks/store.ts";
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

const holding = (home: string, copy: string, session = home) =>
  ({ session, folder: home, title: "t", startedAt: 0, socket: "a.sock", copy }) as const;

function ran(copy: string, end: (task: OwnedTask) => void, session?: string) {
  const store = openTaskStore({ directory: home() });
  makeCopyDirectory(home(), copy);
  const task = store.create(holding(home(), copy, session));
  end(task);
  task[Symbol.dispose]();
  return { store, id: task.id };
}

const keptWith = (copy: string) => (task: OwnedTask) => {
  task.deliver({ folder: "/app", changed: [], conflicts: [], left: ["x"], copy: copyDirectory(home(), copy) });
  task.end({ kind: "finished", at: 0 });
};

test.each([
  ["that was not delivered", keptWith("aaaaaaaa")],
  ["of an interrupted task", () => {}],
])("a task with a copy %s is never pruned, and stays in the list", (_, end) => {
  const gone = join(home(), "no-session");
  const { store, id } = ran("aaaaaaaa", end, gone);
  ran("bbbbbbbb", (task) => task.end({ kind: "finished", at: 0 }), gone);
  expect(store.list().map((record) => record.id)).toEqual([id]);
  expect(existsSync(copyDirectory(home(), "aaaaaaaa"))).toBe(true);
});

test("while a task record cannot be read, no copy is taken for unowned", async () => {
  makeCopyDirectory(home(), "cccccccc");
  await utimes(copyDirectory(home(), "cccccccc"), TWO_DAYS_AGO(), TWO_DAYS_AGO());
  openTaskStore({ directory: home() });
  await writeFile(join(home(), "_tasks", "9.json"), "half a rec");
  ran("aaaaaaaa", (task) => task.end({ kind: "finished", at: 0 }));
  expect(existsSync(copyDirectory(home(), "cccccccc"))).toBe(true);
});

test("removing a task that holds changes says so before the second press", () => {
  const { store, id } = ran("aaaaaaaa", keptWith("aaaaaaaa"));
  const rows = taskRows([{ record: store.read(id)!, state: { kind: "finished", at: 0 } }], 0);
  const list = taskListPrompt(
    { title: "", empty: "", rows: () => rows, problem: () => undefined, confirm: () => {} },
    createPalette({ NO_COLOR: "1" }),
    () => 24,
  );
  const shown = () => list.lines(100).join("\n");
  expect(shown()).not.toContain("not delivered");
  list.press({ name: "text", text: "x" });
  expect(shown()).toContain("x again deletes its changes that were not delivered");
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
