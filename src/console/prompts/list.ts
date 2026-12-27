import { cut } from "~/console/rendering/cut.ts";
import type { Palette } from "~/console/rendering/palette.ts";
import { editInput, emptyInput, type Input } from "~/console/prompts/input.ts";
import type { Key } from "~/console/prompts/keys.ts";
import { keyed } from "~/console/rendering/key-names.ts";

export type Option<T extends string = string> = {
  value: T;
  label: string;
  hint?: string;
  tag?: string;
  keepsHint?: boolean;
  cannotDelete?: string;
};

export type List = { filter: Input; selected: number };

const MOST_ROWS = 10;
const ROWS_AROUND_OPTIONS = 4;

export function windowAt(selected: number, length: number, most: number) {
  return Math.max(0, Math.min(selected - Math.floor(most / 2), length - most));
}

export function step(index: number, by: number, count: number) {
  return (index + by + count) % count;
}

export function createList(options: Option[], initialValue?: string): List {
  const initial = options.findIndex((option) => option.value === initialValue);
  return { filter: emptyInput, selected: Math.max(0, initial) };
}

export function matching<T extends string>(options: Option<T>[], { filter }: List) {
  const wanted = (filter.before + filter.after).toLowerCase();
  return options.filter((option) =>
    [option.label, option.hint, option.value].some((part) => part?.toLowerCase().includes(wanted)),
  );
}

export function editList(options: Option[], list: List, key: Key): List {
  const count = matching(options, list).length;
  if (key.name === "up" || key.name === "down") {
    const by = key.name === "up" ? -1 : 1;
    return { ...list, selected: count ? step(list.selected, by, count) : 0 };
  }
  const filter = editInput(list.filter, key);
  const isSameText = filter.before + filter.after === list.filter.before + list.filter.after;
  return { filter, selected: isSameText ? list.selected : 0 };
}

export type ListFooter = { keys?: string; note?: string };

export function renderList(
  title: string,
  options: Option[],
  list: List,
  columns: number,
  palette: Palette,
  rows = Infinity,
  { keys, note }: ListFooter = {},
) {
  const found = matching(options, list);
  const most = Math.max(1, Math.min(MOST_ROWS, rows - ROWS_AROUND_OPTIONS - (note ? 1 : 0)));
  const first = windowAt(list.selected, found.length, most);
  const window = found.slice(first, first + most);
  const hidden = found.length - window.length;
  const shown = window.map((option, index) => renderOption(option, first + index === list.selected, columns, palette));
  return [
    palette.text(cut(title, columns)),
    `${palette.dim("Filter:")} ${cut(list.filter.before + list.filter.after, columns - 8)}`,
    ...(found.length > 0 ? shown : [palette.dim("  no match")]),
    ...(hidden > 0 ? [palette.dim(`  … ${hidden} more`)] : []),
    ...(note ? [palette.dim(cut(note, columns))] : []),
    keyed(cut(["↑↓ select · enter confirm · esc cancel", keys].filter(Boolean).join(" · "), columns), palette),
  ];
}

function renderOption({ label, hint, tag, keepsHint }: Option, isSelected: boolean, columns: number, palette: Palette) {
  const shownTag = tag ? `  ${tag}` : "";
  const reserved = keepsHint && hint ? Bun.stringWidth(hint) + 2 : 0;
  const name = cut(label, columns - 2 - shownTag.length - reserved);
  const room = columns - 4 - Bun.stringWidth(name) - shownTag.length;
  const shownHint = hint && room > 1 ? `  ${cut(hint, room)}` : "";
  const marked = isSelected ? palette.strong(`› ${name}`) : palette.muted(`  ${name}`);
  return `${marked}${palette.dim(shownHint)}${palette.dim(shownTag)}`;
}
