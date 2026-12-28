import { cut } from "~/console/rendering/cut.ts";
import type { Palette } from "~/console/rendering/palette.ts";
import { editInput, emptyInput, type Input } from "~/console/prompts/input.ts";
import type { Key } from "~/console/prompts/keys.ts";
import { keyed } from "~/console/rendering/key-names.ts";
import { keyLines, keyRoom } from "~/console/rendering/key-rows.ts";
import { toRows } from "~/console/rendering/rows.ts";
import { gap } from "~/console/rendering/spacing.ts";
import { allowedEdits, editsBetween } from "~/support/spelling.ts";

export type Option<T extends string = string> = {
  value: T;
  label: string;
  hint?: string;
  tag?: string;
  keepsHint?: boolean;
  column?: number;
  cannotDelete?: string;
  asks?: boolean;
};

export type List = { filter: Input; selected: number };

const MOST_ROWS = 10;
const SHORTEST_TYPO = 4;
const SHORTEST_NAME = 10;
const SHORTEST_ASKED_NAME = 3;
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
  const words = wordsOf(filter.before + filter.after);
  const having = (has: (text: string, word: string) => boolean) =>
    options.filter((option) => words.every((word) => has(textOf(option), word)));
  const exact = having((text, word) => text.includes(word));
  return exact.length > 0 ? exact : having(resembles);
}

const wordsOf = (text: string) => text.toLowerCase().split(/\s+/).filter(Boolean);

const textOf = ({ label, hint, value }: Option) => [label, hint, value].join(" ").toLowerCase();

function resembles(text: string, word: string) {
  if (text.includes(word)) return true;
  if (word.length < SHORTEST_TYPO || /\d/.test(word)) return false;
  return text.split(/[^\p{L}\p{N}]+/u).some((known) => isTypo(word, known));
}

function isTypo(word: string, known: string) {
  const edits = Math.min(editsBetween(word, known), editsBetween(word, known.slice(0, word.length)));
  return edits <= allowedEdits(word, known);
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

export type ListFooter = { keys?: string; about?: string; note?: string; escape?: string; around?: number };

export function renderList(
  title: string,
  options: Option[],
  list: List,
  columns: number,
  palette: Palette,
  rows = Infinity,
  { keys, about, note, escape = "esc cancel", around = 0 }: ListFooter = {},
) {
  const found = matching(options, list);
  const heading = Bun.wrapAnsi(Bun.stripANSI(title).replace(/\p{Cc}+/gu, " "), columns, { hard: true }).split("\n");
  const hint = [`↑↓ select · enter confirm · ${escape}`, keys].filter(Boolean).join(" · ");
  const footer = keyLines(hint, columns, keyRoom(rows));
  const apart = gap(rows);
  const under = about ? toRows(about, columns).map((row) => row.text) : [];
  const fixed = ROWS_AROUND_OPTIONS + heading.length - 1 + under.length + (note ? 1 : 0) + footer.length - 1;
  const taken = fixed + apart.length * 2 + around;
  const most = Math.max(1, Math.min(MOST_ROWS, rows - taken));
  const first = windowAt(list.selected, found.length, most);
  const window = found.slice(first, first + most);
  const hidden = found.length - window.length;
  const shown = window.map((option, index) => renderOption(option, first + index === list.selected, columns, palette));
  return [
    ...heading.map((line) => palette.text(line)),
    ...under.map((line) => palette.muted(line)),
    ...apart,
    `${palette.dim("Filter:")} ${cut(list.filter.before + list.filter.after, columns - 8)}`,
    ...(found.length > 0 ? shown : [palette.dim("  no match")]),
    ...(hidden > 0 ? [palette.dim(`  … ${hidden} more`)] : []),
    ...(note ? [palette.dim(cut(note, columns))] : []),
    ...apart,
    ...footer.map((line) => keyed(line, palette)),
  ];
}

function renderOption(
  { label, hint, tag, keepsHint, column = 0, asks }: Option,
  isSelected: boolean,
  columns: number,
  palette: Palette,
) {
  const space = columns - 2;
  const least = Math.min(asks ? SHORTEST_ASKED_NAME : SHORTEST_NAME, Bun.stringWidth(label));
  const tagRoom = space - least - 2;
  const shownTag = tag && tagRoom > 1 ? `  ${cut(tag, tagRoom)}` : "";
  const wanted = keepsHint && hint ? Bun.stringWidth(hint) + 2 : 0;
  const reserved = Math.min(wanted, Math.max(0, space - Bun.stringWidth(shownTag) - least));
  const name = cut(label, space - Bun.stringWidth(shownTag) - reserved);
  const taken = 4 + Bun.stringWidth(name) + Bun.stringWidth(shownTag);
  const padding = Math.max(0, Math.min(column - Bun.stringWidth(name), columns - taken - 2));
  const gap = " ".repeat(padding);
  const room = columns - taken - gap.length;
  const shownHint = hint && room > 1 ? `${gap}  ${cut(hint, room)}` : "";
  const marked = isSelected ? palette.strong(`› ${name}`) : palette.muted(`  ${name}`);
  return `${marked}${palette.dim(shownHint)}${palette.dim(shownTag)}`;
}
