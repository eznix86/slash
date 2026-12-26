import type { Key } from "~/console/prompts/keys.ts";
import { cut } from "~/console/rendering/cut.ts";
import type { Palette } from "~/console/rendering/palette.ts";
import { toRows } from "~/console/rendering/rows.ts";

const MOST_ROWS = 10;
const ROWS_AROUND_ITEMS = 6;

export function createCursor<Item>(items: () => readonly Item[], idOf: (item: Item) => string | number) {
  let at: { id?: string | number; index: number } = { index: 0 };

  function selected() {
    const all = items();
    const known = all.findIndex((item) => idOf(item) === at.id);
    const index = known < 0 ? Math.max(0, Math.min(at.index, all.length - 1)) : known;
    return { items: all, index, item: all[index] };
  }

  function select(index: number) {
    const item = items()[index];
    at = { id: item === undefined ? undefined : idOf(item), index };
  }

  return {
    selected,
    keep: () => select(selected().index),
    keepIfNoneChosen() {
      if (at.id === undefined && items().length > 0) select(selected().index);
    },
    toEnd() {
      at = { index: Number.MAX_SAFE_INTEGER };
    },
    move(step: number) {
      const { items: all, index } = selected();
      if (all.length > 0) select((index + step + all.length) % all.length);
    },
  };
}

type Rows<Item> = {
  items: readonly Item[];
  index: number;
  columns: number;
  rows: number;
  palette: Palette;
  line: (item: Item, isSelected: boolean) => string;
  whole: (item: Item) => string;
};

export function itemRows<Item>({ items, index, columns, rows, palette, line, whole }: Rows<Item>) {
  const most = Math.max(1, Math.min(MOST_ROWS, rows - ROWS_AROUND_ITEMS));
  const first = Math.max(0, Math.min(index - Math.floor(most / 2), items.length - most));
  const lines = items.slice(first, first + most).map((item, at) => line(item, first + at === index));
  if (items.length > most) lines.push(palette.dim(`  … ${items.length - most} more`));
  const text = whole(items[index]!);
  if (Bun.stringWidth(text) > columns - 4) {
    const full = toRows(text, columns - 4).map((row) => `    ${palette.dim(row.text)}`);
    if (lines.length + full.length <= rows - ROWS_AROUND_ITEMS) lines.push(...full);
  }
  return lines;
}

export function emptyRow(text: string, columns: number, palette: Palette) {
  return `  ${palette.dim(cut(text, columns - 2))}`;
}

export function isRemovalKey(key: Key) {
  if (key.name === "backspace" || key.name === "delete") return true;
  return key.name === "text" && !key.isPasted && key.text === "x";
}
