import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import { todoTools } from "~/agent/todo-tool.ts";
import { openTodoList } from "~/todos/store.ts";

let directory: string;
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "todos-"));
});
afterEach(() => rm(directory, { recursive: true, force: true }));

const add = (text: string) => ({ kind: "add" as const, text });

test("an id is never used again in a list", async () => {
  const todos = openTodoList(directory);
  await todos.change([add("one"), add("two")], { by: "user" });
  await todos.change([{ kind: "remove", id: 2 }], { by: "user" });
  const { items } = await todos.change([add("three")], { by: "agent" });
  expect(items.map(({ id, text, by }) => [id, text, by])).toEqual([
    [1, "one", "user"],
    [3, "three", "agent"],
  ]);
});

test("changes made at the same time are all kept", async () => {
  const texts = Array.from({ length: 12 }, (_, index) => `item ${index}`);
  await Promise.all(texts.map((text) => openTodoList(directory).change([add(text)], { by: "user" })));
  const { items } = await openTodoList(directory).load();
  expect(items.map((item) => item.text).sort()).toEqual(texts.sort());
  expect(new Set(items.map((item) => item.id)).size).toBe(12);
});

test("a change with an unknown id or an empty text changes nothing", async () => {
  const todos = openTodoList(directory);
  await todos.change([add("one")], { by: "user" });
  await expect(todos.change([add("two"), { kind: "remove", id: 9 }], { by: "agent" })).rejects.toThrow(
    "There is no todo 9",
  );
  await expect(todos.change([add(" \n ")], { by: "user" })).rejects.toThrow("A todo needs text");
  expect((await todos.load()).items).toHaveLength(1);
});

test("a damaged list is named and never overwritten", async () => {
  const path = join(directory, "todos.json");
  await Bun.write(path, "{ broken");
  const todos = openTodoList(directory);
  await expect(todos.load()).rejects.toThrow("todos.json is damaged");
  await expect(todos.change([add("one")], { by: "user" })).rejects.toThrow("is damaged");
  expect(await Bun.file(path).text()).toBe("{ broken");
});

test("a todos call that runs again after a crash does not add twice", async () => {
  const [tool] = todoTools(openTodoList(directory)).tools!;
  const memos = new Map<string, unknown>();
  const api = {
    memo: async (name: string, candidate: unknown) => memos.get(name) ?? (memos.set(name, candidate), candidate),
  };
  const call = () => tool!.execute({ add: ["once"] } as never, api as never, context);
  await call();
  await call();
  expect(tool!.replay).toBe("safe");
  expect((await openTodoList(directory).load()).items).toHaveLength(1);
});
