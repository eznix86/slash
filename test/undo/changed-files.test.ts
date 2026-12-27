import { expect, test } from "bun:test";
import { at, freshProjectForEachTest, put, recorder, run, sh } from "~test/support/undo.ts";

freshProjectForEachTest();

const change =
  (...commands: string[]) =>
  async () => {
    const one = recorder();
    await one.begin("change things");
    await one.beforeChange("change things");
    for (const command of commands) sh(command);
    return one.take();
  };

test("what a command changed, made and deleted, by most changed lines", async () => {
  await put("edited.txt", "one\n");
  await put("gone.txt", "1\n2\n3\n4\n");

  const changed = await change(
    "echo two >> edited.txt",
    "rm gone.txt",
    "printf 'a\\nb\\n' > made.txt",
    "printf '\\0' > bin",
  )();

  expect(changed).toEqual({
    count: 4,
    lines: { added: 3, removed: 4 },
    isUndoable: true,
    rows: [
      { kind: "deleted", path: "gone.txt", lines: { added: 0, removed: 4 } },
      { kind: "new", path: "made.txt", lines: { added: 2, removed: 0 } },
      { kind: "changed", path: "edited.txt", lines: { added: 1, removed: 0 } },
      { kind: "new", path: "bin" },
    ],
  });
});

test("only five files are named, the count covers all", async () => {
  const changed = await change("for n in 1 2 3 4 5 6 7; do echo $n > $n.txt; done")();

  expect([changed?.count, changed?.lines.added, changed?.rows.length]).toEqual([7, 7, 5]);
});

test("a file too big to keep has no counts and undo is not offered", async () => {
  const changed = await change("head -c 6000000 /dev/zero > big")();

  expect(changed).toMatchObject({ isUndoable: false, rows: [{ kind: "notKept", path: "big" }] });
});

test("a file saved beside the run leaves the list unsure, so there is none", async () => {
  const one = recorder();
  await one.begin("change things");
  await one.beforeChange("change things");
  sh("echo mine > a.txt");
  one.afterChange("change");
  await Bun.sleep(20);
  await put("mine.txt", "saved by hand\n");

  expect(await one.take()).toBeUndefined();
});

test("a snapshot that was too slow or too big gives no list", async () => {
  await put("a.txt", "one\n");
  const one = recorder({ limits: { files: 0, milliseconds: 2500 } });
  await one.begin("change things");
  await one.beforeChange("change things", at("a.txt"));
  sh("echo two >> a.txt");

  expect(await one.take()).toBeUndefined();
});

test("a list is given once, and not after it was forgotten", async () => {
  const one = recorder();
  await one.begin("change things");
  await one.beforeChange("change things");
  sh("echo mine > a.txt");

  expect(await one.take()).toMatchObject({ count: 1 });
  expect(await one.take()).toBeUndefined();

  await run(() => sh("echo more > b.txt"));
  await one.begin("change again");
  await one.beforeChange("change again");
  sh("echo other > c.txt");
  await one.end();
  one.forget();
  expect(await one.take()).toBeUndefined();
});

test("a command left from the run before leaves no list", async () => {
  const one = recorder();
  await one.begin("first");
  await one.beforeChange("first", undefined, "command");
  await one.begin("second");
  await one.beforeChange("second", undefined, "call");
  sh("echo late > a.txt");

  expect(await one.take()).toBeUndefined();
});

test("a run that was resumed has no list, and the next one has", async () => {
  const one = recorder();
  one.resumed();
  await one.begin("resumed");
  await one.beforeChange("resumed");
  sh("echo half > a.txt");
  one.afterChange("change");
  expect(await one.take()).toBeUndefined();

  await one.begin("next");
  await one.beforeChange("next");
  sh("echo whole > b.txt");
  expect(await one.take()).toMatchObject({ count: 1 });
});

test("undo is not offered while another run works in the folder", async () => {
  const reader = recorder({ session: "two" });
  await reader.begin("only read");

  expect(await change("echo new > a.txt")()).toMatchObject({ isUndoable: false });
  await reader.end();
});

test("a new turn does not drop what a run that is still open has changed", async () => {
  const one = recorder();
  await one.begin("change things");
  await one.beforeChange("change things");
  sh("echo mine > a.txt");
  one.forget();

  expect(one.isDirty()).toBe(true);
});
