import { toRows } from "~/console/rendering/rows.ts";

const NARROW = 50;
const UNDER = 6;

export type Pair = { name: string; text: string };

export type Columns = { columns: number; column: number };

export const widest = (names: readonly string[]) => Math.max(...names.map((name) => Bun.stringWidth(name)));

export function hungRows(line: string, columns: number, indent: number) {
  return toRows(line, columns, { indent }).map((row) => row.text);
}

export function pairRows({ name, text }: Pair, { columns, column }: Columns) {
  if (columns < NARROW) {
    return [...hungRows(`  ${name}`, columns, 2), ...hungRows(`${" ".repeat(UNDER)}${text}`, columns, UNDER)];
  }
  const padding = " ".repeat(column - Bun.stringWidth(name));
  return hungRows(`  ${name}${padding}  ${text}`, columns, column + 4);
}
