import { cut } from "~/console/rendering/cut.ts";
import type { Palette } from "~/console/rendering/palette.ts";
import { editInput, emptyInput, type Input } from "~/console/prompts/input.ts";
import type { Key } from "~/console/prompts/keys.ts";
import { keyed } from "~/console/rendering/key-names.ts";
import { FILTER_KEY, keyLines, keyRoom } from "~/console/rendering/key-rows.ts";
import { toRows } from "~/console/rendering/rows.ts";
import { gap } from "~/console/rendering/spacing.ts";
import { allowedEdits, editsBetween } from "~/support/spelling.ts";

export type Option<T extends string = string> = {
  value: T;
  label: string;
  hint?: string;
  tag?: string;
  keepsHint?: boolean;
  cannotDelete?: string;
  asks?: string;
};

export type List = { filter: Input; selected: number };

const MOST_ROWS = 10;
const SHORTEST_TYPO = 4;
const SHORTEST_NAME = 10;
const SHORTEST_ASKED_NAME = 3;
const ROWS_AROUND_OPTIONS = 3;
const COLUMN_GAP = 3;
const NARROW_GAP = 2;
const NARROW = 40;
const LEAST_ASKED_GAP = 2;
const LEAST_DETAIL = 5;
const LEAST_STATUS = 2;
const FILTER = "Filter: ";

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
  const hint = [`↑↓ select · ${FILTER_KEY} · enter confirm · ${escape}`, keys].filter(Boolean).join(" · ");
  const footer = keyLines(hint, columns, keyRoom(rows));
  const apart = gap(rows);
  const under = about ? toRows(about, columns).map((row) => row.text) : [];
  const fixed = ROWS_AROUND_OPTIONS + heading.length - 1 + under.length + (note ? 1 : 0) + footer.length - 1;
  const widths = widthsOf(found, columns - 2);
  const room = rows - fixed - apart.length * 2 - around;
  const needed = Math.max(0, ...found.map((one) => spelledOut({ ...one, asks: undefined }, widths, columns).length));
  const reserved = Math.max(0, Math.min(needed, room - 1));
  const most = Math.max(1, Math.min(MOST_ROWS, room - reserved));
  const first = windowAt(list.selected, found.length, most);
  const window = found.slice(first, first + most);
  const hidden = found.length - window.length;
  const chosen = found[list.selected];
  const detail = chosen ? spelledOut(chosen, widths, columns) : [];
  const spelled = Array.from({ length: reserved }, (_, at) => (detail[at] ? palette.dim(`    ${detail[at]}`) : ""));
  const shown = window.map((option, index) =>
    renderOption(option, { isSelected: first + index === list.selected, widths, columns, palette }),
  );
  return [
    ...topLines([heading, under], list.filter.before + list.filter.after, { apart, columns, palette }),
    ...(found.length > 0 ? shown : [palette.dim("  no match")]),
    ...(hidden > 0 ? [palette.dim(`  … ${hidden} more`)] : []),
    ...spelled,
    ...(note ? [palette.dim(cut(note, columns))] : []),
    ...apart,
    ...footer.map((line) => keyed(line, palette)),
  ];
}

function spelledOut({ label, hint, asks }: Option, { name, detail }: Widths, columns: number) {
  const isNameCut = Boolean(hint) && !asks && Bun.stringWidth(label) > name;
  const isHintCut = Boolean(hint) && (Boolean(asks) || Bun.stringWidth(hint!) > detail);
  const whole = [isNameCut ? label : "", isHintCut ? hint : ""].filter(Boolean).join(" · ");
  return whole ? toRows(whole, columns - 4).map((row) => row.text) : [];
}

type Top = { apart: string[]; columns: number; palette: Palette };

function topLines([heading, under]: [string[], string[]], typed: string, { apart, columns, palette }: Top) {
  const titled = [...heading.map((line) => palette.text(line)), ...under.map((line) => palette.muted(line))];
  if (!typed) return [...titled, ...apart];
  const filter = `${palette.dim(FILTER.trimEnd())} ${cut(typed, columns - FILTER.length)}`;
  return apart.length > 0 ? [...titled, filter] : [...titled.slice(0, -1), filter];
}

type Widths = { name: number; detail: number; status: number; gap: number };

function fittingWidth(wanted: number, room: number, least: number) {
  const width = Math.min(wanted, room);
  return width >= Math.min(least, wanted) ? Math.max(0, width) : 0;
}

function widthsOf(options: Option[], space: number): Widths {
  const apart = space < NARROW ? NARROW_GAP : COLUMN_GAP;
  const widest = (of: (option: Option) => string | undefined) =>
    options.reduce((most, option) => Math.max(most, Bun.stringWidth(of(option) ?? "")), 0);
  const name = widest((one) => (isFollowed(one) ? one.label : undefined));
  const [detail, status] = [widest((one) => one.hint), widest((one) => one.tag)];
  const least = Math.min(SHORTEST_NAME, name);
  const forStatus = fittingWidth(status, space - least - apart, LEAST_STATUS);
  const rest = space - (forStatus ? forStatus + apart : 0);
  const keepsDetail = options.some((option) => option.keepsHint);
  const shared = keepsDetail ? Math.max(least, Math.floor(rest / 2), rest - detail - apart) : rest;
  const forDetail = fittingWidth(detail, rest - Math.min(name, shared) - apart, LEAST_DETAIL);
  return { name: Math.min(name, forDetail ? shared : rest), detail: forDetail, status: forStatus, gap: apart };
}

const isFollowed = ({ hint, tag }: Option) => Boolean(hint || tag);

const filled = (text: string, width: number) => `${text}${" ".repeat(Math.max(0, width - Bun.stringWidth(text)))}`;

type Drawn = { isSelected: boolean; widths: Widths; columns: number; palette: Palette };

function renderOption(option: Option, { isSelected, widths, columns, palette }: Drawn) {
  const { name, after } = option.asks ? asked(option, widths, columns - 2) : listed(option, widths, columns - 2);
  const marked = isSelected ? palette.strong(`› ${name}`) : palette.muted(`  ${name}`);
  return `${marked}${palette.dim(after)}`;
}

function listed(option: Option, { name, detail, status, gap: apart }: Widths, space: number) {
  const { label, hint = "", tag } = option;
  if (!isFollowed(option)) return { name: cut(label, space), after: "" };
  const gap = " ".repeat(apart);
  const shown = cut(label, name);
  const detailed = detail ? `${gap}${filled(cut(hint, detail), detail)}` : "";
  const tagged = status && tag ? `${gap}${cut(tag, status)}` : "";
  const after = `${" ".repeat(name - Bun.stringWidth(shown))}${detailed}${tagged}`.trimEnd();
  return { name: shown, after };
}

function asked({ label, asks = "" }: Option, widths: Widths, space: number) {
  const column = Math.max(widths.name, Bun.stringWidth(label));
  const start = Math.min(column + widths.gap, space - Bun.stringWidth(asks));
  const least = Math.min(SHORTEST_ASKED_NAME, Bun.stringWidth(label));
  const name = cut(label, Math.max(least, Math.min(column, start - LEAST_ASKED_GAP)));
  const gap = " ".repeat(Math.max(LEAST_ASKED_GAP, start - Bun.stringWidth(name)));
  return { name, after: `${gap}${cut(asks, space - Bun.stringWidth(name) - gap.length)}` };
}
