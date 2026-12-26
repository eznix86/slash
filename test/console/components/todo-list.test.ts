import { expect, test } from "bun:test";
import { renderTodos } from "~/console/components/todo-list.ts";
import { createPalette } from "~/console/rendering/palette.ts";
import type { ShownTodo, TodoState } from "~/todos/list.ts";

const plain = createPalette({ NO_COLOR: "1" });
const items = (...states: TodoState[]): ShownTodo[] => states.map((state, at) => ({ state, text: `step ${at + 1}` }));

test("a long list keeps ten rows, with the open and doing items first, in list order", () => {
  const long = items(...Array<TodoState>(9).fill("done"), "doing", "open", "open");
  expect(renderTodos(long, 80, plain)).toEqual([
    "● Todos · 9 of 12 done",
    ...[1, 2, 3, 4, 5, 6].map((at) => `├ ✓ step ${at}`),
    "├ › step 10",
    "├ · step 11",
    "├ · step 12",
    "└ … 3 more",
  ]);
});

test("ten items are all shown", () => {
  const ten = renderTodos(items(...Array<TodoState>(10).fill("open")), 80, plain);
  expect(ten).toHaveLength(11);
  expect(ten.at(-1)).toBe("└ · step 10");
});

test("text is cleaned, kept on one row and cut to the width", () => {
  const rows = renderTodos([{ state: "open", text: `\x1b[2Ja\tb ${"x".repeat(40)}` }], 20, plain);
  expect(rows[1]).toBe(`└ · a b ${"x".repeat(11)}…`);
});
