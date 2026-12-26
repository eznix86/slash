import { PLAIN_PEN, type Pen } from "~/console/rendering/pen.ts";

export type Cell = { text: string; pen: Pen };

export type Line = Cell[];

export const BLANK: Cell = { text: " ", pen: PLAIN_PEN };

export type Cursor = { row: number; column: number; isPastEnd: boolean };

export type Charsets = { isDrawing: [boolean, boolean]; active: 0 | 1 };

export type Saved = { cursor: Cursor; charsets: Charsets; isFromOrigin: boolean; pen: Pen };

export function createBuffer(rows: number) {
  return {
    lines: Array.from({ length: rows }, (): Line => []),
    cursor: { row: 0, column: 0, isPastEnd: false } satisfies Cursor as Cursor,
    saved: undefined as Saved | undefined,
    top: 0,
    bottom: rows - 1,
  };
}

export type ScreenBuffer = ReturnType<typeof createBuffer>;

const isSecondHalf = (line: Line, at: number) => line[at]?.text === "";

function splitWide(line: Line, from: number, to: number) {
  if (isSecondHalf(line, from)) line[from - 1] = line[from] = BLANK;
  for (let after = to; isSecondHalf(line, after); after++) line[after] = BLANK;
}

function padTo(line: Line, column: number) {
  while (line.length < column) line.push(BLANK);
}

export function putCell(line: Line, column: number, { text, pen }: Cell, width: number) {
  padTo(line, column);
  splitWide(line, column, column + width);
  line.splice(column, width, { text, pen }, ...Array<Cell>(width - 1).fill({ text: "", pen }));
}

export function blankCells(line: Line, from: number, to: number) {
  if (from >= line.length) return;
  splitWide(line, from, to);
  if (to >= line.length) line.length = from;
  else line.fill(BLANK, from, to);
}

export function insertCells(line: Line, column: number, count: number, columns: number) {
  if (column >= line.length) return;
  splitWide(line, column, column);
  line.splice(column, 0, ...Array<Cell>(Math.min(count, columns - column)).fill(BLANK));
  blankCells(line, columns, Infinity);
}

export function deleteCells(line: Line, column: number, count: number) {
  if (column >= line.length) return;
  splitWide(line, column, column + count);
  line.splice(column, count);
}

export function scrollUp(buffer: ScreenBuffer, from: number, count: number) {
  const removed: Line[] = [];
  for (let step = 0; step < Math.min(count, buffer.bottom - from + 1); step++) {
    removed.push(...buffer.lines.splice(from, 1));
    buffer.lines.splice(buffer.bottom, 0, []);
  }
  return removed;
}

export function scrollDown(buffer: ScreenBuffer, from: number, count: number) {
  for (let step = 0; step < Math.min(count, buffer.bottom - from + 1); step++) {
    buffer.lines.splice(buffer.bottom, 1);
    buffer.lines.splice(from, 0, []);
  }
}

export function resizeBuffer(buffer: ScreenBuffer, rows: number, columns: number) {
  const removed: Line[] = [];
  const { lines, cursor } = buffer;
  while (lines.length > rows) {
    if (lines.length - 1 > cursor.row && lines.at(-1)!.every((cell) => cell.text.trim() === "")) lines.pop();
    else {
      removed.push(lines.shift()!);
      cursor.row = Math.max(0, cursor.row - 1);
    }
  }
  while (lines.length < rows) lines.push([]);
  cursor.row = Math.min(cursor.row, rows - 1);
  cursor.column = Math.min(cursor.column, columns - 1);
  cursor.isPastEnd = false;
  buffer.top = 0;
  buffer.bottom = rows - 1;
  return removed;
}
