import { joinRows, toRows } from "~/console/rendering/rows.ts";

const TABLE_ROW = /^( {2}\S.*? {2,})(\S.*)$/;
const LEAST_SECOND_COLUMN = 24;
const UNDER_FIRST = 6;

function tableLine(line: string, columns: number) {
  const [, first, second] = TABLE_ROW.exec(line) ?? [];
  if (Bun.stringWidth(line) <= columns) return line;
  if (first === undefined || second === undefined) return joinRows(toRows(line, columns));
  if (columns - first.length >= LEAST_SECOND_COLUMN) {
    return joinRows(toRows(line, columns, { indent: first.length }));
  }
  const under = `${" ".repeat(UNDER_FIRST)}${second}`;
  return [first.trimEnd(), under].map((part) => joinRows(toRows(part, columns))).join("\n");
}

export function fittedTable(text: string, columns: number) {
  return text
    .split("\n")
    .map((line) => tableLine(line, columns))
    .join("\n");
}
