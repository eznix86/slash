import { clean } from "~/console/rendering/clean.ts";
import { painterFor } from "~/console/rendering/code-colors.ts";
import { clip } from "~/console/rendering/cut.ts";
import type { Palette } from "~/console/rendering/palette.ts";
import { counted } from "~/support/counted.ts";

export type Changes = { added: number; removed: number; lines: readonly string[]; dropped: number };

const MOST_HIDDEN_DETAILS = 8;
const DIFF_LINE = /^([+\- ])( *\d*) (.*)$/s;
const MOST_REMOVED_WHEN_FULL = 3;

export const hiddenChanges = ({ lines, dropped }: Changes) => Math.max(0, lines.length - MOST_HIDDEN_DETAILS) + dropped;

type Frame = { path: string; trunk: string; bar: string; columns: number; isShown: boolean };

export function changedRows(changes: Changes, { path, trunk, bar, columns, isShown }: Frame, palette: Palette) {
  const { lines, dropped } = changes;
  const shown = isShown ? lines : firstChosen(lines, MOST_HIDDEN_DETAILS);
  const margin = `${trunk}${bar}`;
  const room = columns - Bun.stringWidth(margin);
  const paintCode = painterFor(path, palette) ?? ((text: string) => text);
  const rows = shown.map((line) => `${palette.dim(margin)}${changedRow(line, room, paintCode, palette)}`);
  const more = lines.length - shown.length + dropped;
  if (more > 0)
    rows.push(palette.dim(`${trunk}${clip(`… ${counted(more, "more line")}`, columns - Bun.stringWidth(trunk))}`));
  return rows;
}

function changedRow(line: string, room: number, paintCode: (text: string) => string, palette: Palette) {
  const [, sign = " ", number = "", source = ""] = DIFF_LINE.exec(line) ?? [];
  const head = `${number} ${sign} `;
  const text = clip(clean(source).replaceAll("\t", "    "), room - head.length);
  switch (sign) {
    case "+":
      return `${palette.added(head)}${paintCode(text)}`;
    case "-":
      return palette.removed(`${head}${text}`);
    default:
      return palette.dim(`${head}${text}`);
  }
}

function firstChosen(lines: readonly string[], most: number) {
  const starting = (sign: string) => [...lines.keys()].filter((at) => lines[at]!.startsWith(sign));
  const [removed, added] = [starting("-"), starting("+")];
  const removedFirst = removed.slice(0, Math.max(MOST_REMOVED_WHEN_FULL, most - added.length));
  const changed = [...removedFirst, ...added.slice(0, most - removedFirst.length)];
  const distances = distancesTo(lines.length, new Set([...removed, ...added]));
  const context = [...lines.keys()]
    .filter((at) => distances[at]! > 0)
    .sort((one, other) => distances[one]! - distances[other]! || one - other);
  const chosen = new Set([...changed, ...context].slice(0, most));
  return lines.filter((_, at) => chosen.has(at));
}

function distancesTo(length: number, changed: ReadonlySet<number>) {
  const distances = Array.from({ length }, (_, at) => (changed.has(at) ? 0 : length));
  for (let at = 1; at < length; at++) distances[at] = Math.min(distances[at]!, distances[at - 1]! + 1);
  for (let at = length - 2; at >= 0; at--) distances[at] = Math.min(distances[at]!, distances[at + 1]! + 1);
  return distances;
}
