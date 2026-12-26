import { clean } from "~/console/rendering/clean.ts";
import { cut } from "~/console/rendering/cut.ts";
import type { Palette } from "~/console/rendering/palette.ts";
import { toRows } from "~/console/rendering/rows.ts";
import type { Block } from "~/console/rendering/screen.ts";
import { type ShownTodo, tally, type TodoState } from "~/todos/list.ts";

const MOST_ROWS = 10;
const MARKS: Record<TodoState, string> = { done: "✓", doing: "›", open: "·" };

export const itemText = (text: string) => clean(text).replace(/\s+/g, " ").trim();

export function todoMark(state: TodoState, palette: Palette) {
  return state === "doing" ? palette.text(MARKS[state]) : palette.dim(MARKS[state]);
}

export function renderTodos(items: readonly ShownTodo[], columns: number, palette: Palette) {
  const shown = items.length > MOST_ROWS ? mostUrgent(items, MOST_ROWS - 1) : items;
  const hidden = items.length - shown.length;
  const rows = shown.map((item) => {
    const paint = item.state === "done" ? palette.dim : palette.muted;
    return `${todoMark(item.state, palette)} ${paint(cut(itemText(item.text), columns - 4))}`;
  });
  if (hidden > 0) rows.push(palette.dim(`… ${hidden} more`));
  const header = `${palette.text("●")} ${palette.text("Todos")}${palette.dim(` · ${tally(items)}`)}`;
  return [header, ...rows.map((row, index) => `${palette.dim(index === rows.length - 1 ? "└ " : "├ ")}${row}`)];
}

function mostUrgent(items: readonly ShownTodo[], most: number) {
  const byUrgency = [...items].sort((left, right) => Number(left.state === "done") - Number(right.state === "done"));
  const kept = new Set(byUrgency.slice(0, most));
  return items.filter((item) => kept.has(item));
}

export function createTodoBlock(palette: Palette) {
  let items: readonly ShownTodo[] | undefined;
  const block: Block = {
    kind: "tools",
    rows: (columns) => (items ? renderTodos(items, columns, palette).flatMap((line) => toRows(line, columns)) : []),
    canMoveDown: () => false,
    freeze() {
      items = undefined;
    },
  };
  return {
    block,
    set(next: readonly ShownTodo[]) {
      items = next;
    },
  };
}
