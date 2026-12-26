import { afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import { createProject } from "~test/support/project.ts";
import { todosOf } from "~test/support/todo-list-run.ts";

setDefaultTimeout(20_000);
let project: Awaited<ReturnType<typeof createProject>>;
beforeEach(async () => {
  project = await createProject();
});
afterEach(() => project.remove());
const { saved, add, open, until } = todosOf(() => project);

const REMOVE = "press x again to remove";
const CLEAR = "press c again to clear the done items";

async function tap(run: Awaited<ReturnType<typeof open>>, ...keys: string[]) {
  for (const key of keys) {
    run.type(key);
    await Bun.sleep(250);
  }
}

test("e edits, x twice removes and c twice removes the done items", async () => {
  await add("one", "two", "three");
  const run = await open();
  expect(run.display()).toContain("space check · a add · e edit · x remove · c clear done · esc close");
  await run.press("e", "Edit todo");
  run.type("!\r");
  await until(["open one!", "open two", "open three"]);
  await run.press("\x1b[B", "› ");
  await run.press("x", REMOVE);
  expect(run.display()).toContain(`› · two  ${REMOVE}`);
  await Bun.sleep(250);
  expect(await saved()).toHaveLength(3);
  await tap(run, "x");
  await until(["open one!", "open three"]);
  expect(run.display()).not.toContain(REMOVE);
  await run.press(" ", "1 of 2 done");
  await run.press("c", CLEAR);
  await Bun.sleep(250);
  expect(await saved()).toHaveLength(2);
  await tap(run, "c");
  await until(["open one!"]);
  expect(run.display()).not.toContain(CLEAR);
  await run.close();
});

test.each([
  ["Backspace twice", "\x7f", "\x7f"],
  ["Delete twice", "\x1b[3~", "\x1b[3~"],
  ["x then Backspace", "x", "\x7f"],
])("%s removes the marked item", async (_, first, second) => {
  await add("one", "two");
  const run = await open();
  await run.press(first, REMOVE);
  await Bun.sleep(250);
  await tap(run, second);
  await until(["open two"]);
  await run.close();
});

test("any other key takes the mark away, and d removes nothing", async () => {
  await add("one", "two");
  const run = await open();
  await run.press(" ", "1 of 2 done");
  for (const other of ["\x1b[B", "d", "\x1b[200~x\x1b[201~"]) {
    await tap(run, "x");
    expect(run.display()).toContain(REMOVE);
    await tap(run, other);
    expect(run.display()).not.toContain(REMOVE);
  }
  await tap(run, "c", "x");
  expect(run.display()).not.toContain(CLEAR);
  expect(run.display()).toContain(REMOVE);
  await tap(run, "c");
  expect(run.display()).not.toContain(REMOVE);
  expect(run.display()).toContain(CLEAR);
  await tap(run, "d", "d");
  expect(await saved()).toEqual(["done one", "open two"]);
  await run.close();
});

test("keys in one read, a quick second press and a held key remove nothing", async () => {
  await add("one", "two");
  const run = await open();
  await run.press(" ", "1 of 2 done");
  await tap(run, "xx", "cc", "\x7f\x7f", "\x1b[B");
  for (const key of ["x", "c"]) {
    run.type(key);
    await Bun.sleep(30);
    await tap(run, key, "\x1b[B");
    run.type(key);
    await Bun.sleep(500);
    for (let repeat = 0; repeat < 15; repeat++) {
      run.type(key);
      await Bun.sleep(40);
    }
    await Bun.sleep(300);
    await tap(run, "\x1b[B");
  }
  expect(await saved()).toEqual(["done one", "open two"]);
  await run.close();
});
