import { cut } from "~/console/rendering/cut.ts";

const BETWEEN = " · ";
const ESSENTIAL = /^(?:↑↓|enter\b|esc\b)/;
const MOST_KEY_ROWS = 3;

export const FILTER_KEY = "type to filter";

export const keyRoom = (rows: number) => Math.max(1, Math.min(MOST_KEY_ROWS, Math.floor(rows / 4)));

export function packed(parts: readonly string[], columns: number) {
  const lines: string[] = [];
  for (const part of parts) {
    const longer = `${lines.at(-1)}${BETWEEN}${part}`;
    if (lines.length > 0 && Bun.stringWidth(longer) <= columns) lines[lines.length - 1] = longer;
    else lines.push(part);
  }
  return lines.map((line) => cut(line, columns));
}

const keyOf = (part: string) => part.split(" ")[0]!;

export function keyLines(hint: string, columns: number, most: number) {
  const parts = hint.split(BETWEEN);
  let lines = packed(parts, columns);
  while (lines.length > most) {
    const filter = parts.indexOf(FILTER_KEY);
    const spare = filter < 0 ? parts.findLastIndex((part) => !ESSENTIAL.test(part)) : filter;
    if (spare < 0) return packed(parts.map(keyOf), columns).slice(0, most);
    parts.splice(spare, 1);
    lines = packed(parts, columns);
  }
  return lines;
}
