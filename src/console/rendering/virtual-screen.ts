import { cellsOf } from "~/console/rendering/cells.ts";
import { createEscapeReader, type Token } from "~/console/rendering/escape-reader.ts";
import { PROGRAM_MODES_OFF } from "~/console/rendering/modes.ts";
import { isInverse, penAfter, PLAIN_PEN, sgrFor, styleOf } from "~/console/rendering/pen.ts";
import {
  blankCells,
  type ScreenBuffer,
  type Charsets,
  createBuffer,
  deleteCells,
  insertCells,
  type Line,
  putCell,
  resizeBuffer,
  scrollDown,
  scrollUp,
} from "~/console/rendering/screen-buffer.ts";

export type ScreenSize = { columns: number; rows: number };

const KEPT_SCROLLED = 200;
const DEVICE = "\x1b[?62;22c";
const CLEARED = "\x1b[H\x1b[2J";

const ALTERNATE = new Set([47, 1047, 1049]);

const INPUT_MODES = [1, 1000, 1002, 1003, 1004, 1006, 2004];

const DRAWING: Record<string, string> = {
  "`": "◆",
  a: "▒",
  f: "°",
  g: "±",
  j: "┘",
  k: "┐",
  l: "┌",
  m: "└",
  n: "┼",
  o: "⎺",
  p: "⎻",
  q: "─",
  r: "⎼",
  s: "⎽",
  t: "├",
  u: "┤",
  v: "┴",
  w: "┬",
  x: "│",
  y: "≤",
  z: "≥",
  "{": "π",
  "|": "≠",
  "}": "£",
  "~": "·",
};

type Csi = Extract<Token, { kind: "csi" }>;

const ENDLESS_MARKS = /([\p{M}\p{Cf}]{8})[\p{M}\p{Cf}]+/gu;

const numbersIn = (parameter: string) =>
  parameter
    .replace(/^[<=>?]/, "")
    .split(";")
    .map((one) => Number.parseInt(one, 10) || 0);

const initialCharsets = (): Charsets => ({ isDrawing: [false, false], active: 0 });

export function createVirtualScreen(size: ScreenSize, reply: (text: string) => void) {
  let { columns, rows } = size;
  let main = createBuffer(rows);
  let alternate = createBuffer(rows);
  let buffer: ScreenBuffer = main;
  let charsets = initialCharsets();
  const modes = new Set<number>();
  let isWrapping = true;
  let isFromOrigin = false;
  let isInserting = false;
  let isCursorHidden = false;
  let isKeypad = false;
  let lastPrinted = "";
  let pen = PLAIN_PEN;
  let tabs = defaultTabs();
  let scrolled: string[] = [];
  let dropped = 0;
  let shown = "";

  function defaultTabs() {
    return new Set(Array.from({ length: 128 }, (_, at) => (at + 1) * 8));
  }

  const textOf = (line: Line) =>
    line
      .slice(0, columns)
      .map((cell) => cell.text)
      .join("")
      .trimEnd();
  const line = () => buffer.lines[buffer.cursor.row]!;

  function keep(removed: Line[]) {
    if (buffer !== main) return;
    for (const one of removed) scrolled.push(textOf(one));
    const over = scrolled.length - KEPT_SCROLLED;
    if (over <= 0) return;
    scrolled.splice(0, over);
    dropped += over;
  }

  function scroll(count: number) {
    const removed = scrollUp(buffer, buffer.top, count);
    if (buffer.top === 0) keep(removed);
  }

  function moveTo(row: number, column: number) {
    const { cursor } = buffer;
    const [top, bottom] = isFromOrigin ? [buffer.top, buffer.bottom] : [0, rows - 1];
    cursor.row = Math.max(top, Math.min(row, bottom));
    cursor.column = Math.max(0, Math.min(column, columns - 1));
    cursor.isPastEnd = false;
  }

  const moveToAddress = (row: number, column: number) => moveTo((isFromOrigin ? buffer.top : 0) + row, column);

  function moveRows(count: number) {
    const { row, column } = buffer.cursor;
    const top = row >= buffer.top ? buffer.top : 0;
    const bottom = row <= buffer.bottom ? buffer.bottom : rows - 1;
    moveTo(Math.max(top, Math.min(row + count, bottom)), column);
  }

  function lineFeed() {
    const { cursor } = buffer;
    cursor.isPastEnd = false;
    if (cursor.row === buffer.bottom) scroll(1);
    else cursor.row = Math.min(cursor.row + 1, rows - 1);
  }

  function reverseLineFeed() {
    const { cursor } = buffer;
    cursor.isPastEnd = false;
    if (cursor.row === buffer.top) scrollDown(buffer, buffer.top, 1);
    else cursor.row = Math.max(0, cursor.row - 1);
  }

  function nextLine() {
    buffer.cursor.column = 0;
    lineFeed();
  }

  function put(written: string) {
    const cell = written.length > 1 ? written.replace(ENDLESS_MARKS, "$1") : written;
    const { cursor } = buffer;
    const width = Math.min(Bun.stringWidth(cell), columns);
    if (width === 0) {
      const before = line();
      let at = cursor.isPastEnd ? cursor.column : cursor.column - 1;
      while (before[at]?.text === "") at--;
      const under = before[at];
      if (under) before[at] = { ...under, text: (under.text + cell).replace(ENDLESS_MARKS, "$1") };
      return;
    }
    if (cursor.isPastEnd && isWrapping) nextLine();
    if (cursor.column + width > columns) {
      if (isWrapping) nextLine();
      else cursor.column = columns - width;
    }
    if (isInserting) insertCells(line(), cursor.column, width, columns);
    putCell(line(), cursor.column, { text: cell, pen }, width);
    lastPrinted = cell;
    cursor.column += width;
    cursor.isPastEnd = cursor.column >= columns;
    if (cursor.isPastEnd) cursor.column = columns - 1;
  }

  function print(text: string) {
    const isDrawing = charsets.isDrawing[charsets.active];
    for (const cell of cellsOf(text)) if (cell !== "") put(isDrawing ? (DRAWING[cell] ?? cell) : cell);
  }

  function tab(count: number) {
    let { column } = buffer.cursor;
    for (let step = 0; step < count; step++) {
      do column++;
      while (column < columns - 1 && !tabs.has(column));
    }
    moveTo(buffer.cursor.row, column);
  }

  function tabBack(count: number) {
    let { column } = buffer.cursor;
    for (let step = 0; step < count; step++) {
      do column--;
      while (column > 0 && !tabs.has(column));
    }
    moveTo(buffer.cursor.row, column);
  }

  function control(character: string) {
    const { row, column } = buffer.cursor;
    if (character === "\r") moveTo(row, 0);
    else if (character === "\n" || character === "\v" || character === "\f") lineFeed();
    else if (character === "\b") moveTo(row, column - 1);
    else if (character === "\t") tab(1);
    else if (character === "\x0e") charsets.active = 1;
    else if (character === "\x0f") charsets.active = 0;
  }

  function eraseInLine(which: number) {
    const { column } = buffer.cursor;
    blankCells(line(), which === 0 ? column : 0, which === 1 ? column + 1 : Infinity);
  }

  function eraseInScreen(which: number) {
    const { row } = buffer.cursor;
    if (which === 3) return;
    buffer.lines.forEach((one, at) => {
      if (which === 2 || (which === 0 && at > row) || (which === 1 && at < row)) one.length = 0;
    });
    if (which !== 2) eraseInLine(which);
  }

  function saveCursor() {
    const { cursor } = buffer;
    buffer.saved = { cursor: { ...cursor }, charsets: structuredClone(charsets), isFromOrigin, pen };
  }

  function restoreCursor() {
    const { saved } = buffer;
    charsets = saved ? structuredClone(saved.charsets) : initialCharsets();
    isFromOrigin = saved?.isFromOrigin ?? false;
    pen = saved?.pen ?? PLAIN_PEN;
    const to = saved?.cursor ?? { row: 0, column: 0, isPastEnd: false };
    buffer.cursor = { ...to, row: Math.min(to.row, rows - 1), column: Math.min(to.column, columns - 1) };
  }

  function useAlternate(isAlternate: boolean, mode: number) {
    if (isAlternate === (buffer === alternate)) return;
    if (mode === 1049 && isAlternate) saveCursor();
    if (isAlternate) {
      alternate = createBuffer(rows);
      alternate.cursor = { ...buffer.cursor };
      buffer = alternate;
      return;
    }
    buffer = main;
    if (mode === 1049) restoreCursor();
  }

  function privateMode(mode: number, isOn: boolean) {
    if (INPUT_MODES.includes(mode)) {
      if (isOn) modes.add(mode);
      else modes.delete(mode);
    } else if (ALTERNATE.has(mode)) useAlternate(isOn, mode);
    else if (mode === 1048) (isOn ? saveCursor : restoreCursor)();
    else if (mode === 7) isWrapping = isOn;
    else if (mode === 25) isCursorHidden = !isOn;
    else if (mode === 6) {
      isFromOrigin = isOn;
      moveToAddress(0, 0);
    }
  }

  function modeState(mode: number) {
    const known: Record<number, boolean> = { 6: isFromOrigin, 7: isWrapping, 25: !isCursorHidden };
    for (const one of INPUT_MODES) known[one] = modes.has(one);
    for (const one of ALTERNATE) known[one] = buffer === alternate;
    return mode in known ? (known[mode] ? 1 : 2) : 0;
  }

  function position(prefix: "" | "?") {
    const { row, column } = buffer.cursor;
    return `\x1b[${prefix}${row - (isFromOrigin ? buffer.top : 0) + 1};${column + 1}R`;
  }

  function answer({ parameter, middle, command }: Csi) {
    const [first = 0] = numbersIn(parameter);
    if (command === "n" && parameter === "5") reply("\x1b[0n");
    else if (command === "n" && parameter === "6") reply(position(""));
    else if (command === "n" && parameter === "?6") reply(position("?"));
    else if (command === "c" && (parameter === "" || parameter === "0")) reply(DEVICE);
    else if (command === "c" && parameter.startsWith(">")) reply("\x1b[>0;0;0c");
    else if (command === "t" && parameter === "18") reply(`\x1b[8;${rows};${columns}t`);
    else if (command === "p" && middle === "$" && parameter.startsWith("?")) {
      reply(`\x1b[?${first};${modeState(first)}$y`);
    }
  }

  function setRegion(top: number, bottom: number) {
    const [from, to] = [(top || 1) - 1, Math.min(bottom || rows, rows) - 1];
    if (from >= to) return;
    buffer.top = from;
    buffer.bottom = to;
    moveToAddress(0, 0);
  }

  function sequence(token: Csi) {
    const { parameter, middle, command } = token;
    if (command === "n" || command === "c" || command === "t" || middle === "$") return answer(token);
    if (middle !== "") return;
    const values = numbersIn(parameter);
    const [first = 0, second = 0] = values;
    if (parameter.startsWith("?") && (command === "h" || command === "l")) {
      for (const mode of values) privateMode(mode, command === "h");
      return;
    }
    if (/^[<=>?]/.test(parameter)) return;
    if (command === "m") return void (pen = penAfter(pen, parameter));
    const count = Math.min(first || 1, Math.max(columns, rows));
    const { row, column } = buffer.cursor;
    const isInRegion = row >= buffer.top && row <= buffer.bottom;
    switch (command) {
      case "A":
        return moveRows(-count);
      case "B":
      case "e":
        return moveRows(count);
      case "C":
      case "a":
        return moveTo(row, column + count);
      case "D":
        return moveTo(row, column - count);
      case "E":
        moveRows(count);
        return moveTo(buffer.cursor.row, 0);
      case "F":
        moveRows(-count);
        return moveTo(buffer.cursor.row, 0);
      case "G":
      case "`":
        return moveTo(row, count - 1);
      case "H":
      case "f":
        return moveToAddress(count - 1, (second || 1) - 1);
      case "d":
        return moveToAddress(count - 1, column);
      case "I":
        return tab(count);
      case "Z":
        return tabBack(count);
      case "J":
        return eraseInScreen(first);
      case "K":
        return eraseInLine(first);
      case "X":
        return blankCells(line(), column, column + count);
      case "@":
        return insertCells(line(), column, count, columns);
      case "P":
        return deleteCells(line(), column, count);
      case "L":
        if (isInRegion) scrollDown(buffer, row, count);
        return;
      case "M":
        if (isInRegion) scrollUp(buffer, row, count);
        return;
      case "S":
        return scroll(count);
      case "T":
        return scrollDown(buffer, buffer.top, count);
      case "b":
        if (!lastPrinted) return;
        for (let step = Math.min(first || 1, columns * rows); step > 0; step--) put(lastPrinted);
        return;
      case "g":
        if (first === 3) tabs.clear();
        else tabs.delete(column);
        return;
      case "h":
      case "l":
        if (first === 4) isInserting = command === "h";
        return;
      case "r":
        return setRegion(first, second);
      case "s":
        return saveCursor();
      case "u":
        return restoreCursor();
    }
  }

  function reset() {
    main = createBuffer(rows);
    alternate = createBuffer(rows);
    buffer = main;
    charsets = initialCharsets();
    modes.clear();
    tabs = defaultTabs();
    pen = PLAIN_PEN;
    isWrapping = true;
    isFromOrigin = isInserting = isCursorHidden = isKeypad = false;
  }

  function escape(between: string, final: string) {
    if (between === "(" || between === ")") charsets.isDrawing[between === "(" ? 0 : 1] = final === "0";
    else if (between !== "") return;
    else if (final === "7") saveCursor();
    else if (final === "8") restoreCursor();
    else if (final === "D") lineFeed();
    else if (final === "E") nextLine();
    else if (final === "M") reverseLineFeed();
    else if (final === "H") tabs.add(buffer.cursor.column);
    else if (final === "c") reset();
    else if (final === "Z") reply(DEVICE);
    else if (final === "=" || final === ">") isKeypad = final === "=";
  }

  function forVisitor(token: Token) {
    if (token.kind === "string" || token.raw === "\x05" || token.raw === "\x1bZ") return "";
    if (token.raw === "\x1bc") return `${PROGRAM_MODES_OFF}${CLEARED}`;
    if (token.kind !== "csi") return token.raw;
    const { parameter, middle, command, raw } = token;
    const isQuestion = command === "n" || command === "c" || command === "t" || middle === "$";
    const changesKeys = command === "u" ? /^[<=>?]/.test(parameter) : parameter.startsWith(">");
    if (isQuestion || changesKeys || (command === "J" && numbersIn(parameter)[0] === 3)) return "";
    if (!parameter.startsWith("?") || (command !== "h" && command !== "l")) return raw;
    const values = numbersIn(parameter);
    const others = values.filter((mode) => !ALTERNATE.has(mode));
    if (others.length === values.length) return raw;
    return `${CLEARED}${others.length > 0 ? `\x1b[?${others.join(";")}${command}` : ""}`;
  }

  const read = createEscapeReader((token) => {
    shown += forVisitor(token);
    switch (token.kind) {
      case "text":
        return print(token.raw);
      case "control":
        return control(token.raw);
      case "csi":
        return sequence(token);
      case "escape":
        return escape(token.between, token.final);
      case "string":
        return;
      default:
        return token satisfies never;
    }
  });

  function lines() {
    const all = buffer.lines.map(textOf);
    while (all.at(-1) === "") all.pop();
    return all;
  }

  function painted(line: Line) {
    const cells = line.slice(0, columns);
    while (cells.at(-1)?.text === " " && !styleOf(cells.at(-1)!.pen)) cells.pop();
    let style = "";
    let drawn = "";
    for (const cell of cells) {
      const next = styleOf(cell.pen);
      if (next !== style) drawn += sgrFor((style = next));
      drawn += cell.text;
    }
    return style ? `${drawn}\x1b[0m` : drawn;
  }

  const showsInverse = (line: Line) => line.slice(0, columns).some((cell) => cell.text.trim() && isInverse(cell.pen));

  function marked() {
    return lines().map((text, at) => (showsInverse(buffer.lines[at]!) ? `> ${text.replace(/^ {2}/, "")}` : text));
  }

  return {
    write(chunk: Uint8Array) {
      shown = "";
      read(chunk);
      return shown;
    },
    lines,
    marked,
    cursorLine: () => textOf(line()),
    isAlternate: () => buffer === alternate,
    size: (): ScreenSize => ({ columns, rows }),
    cursor: () => ({ row: buffer.cursor.row, column: buffer.cursor.column, isHidden: isCursorHidden }),
    usesApplicationCursor: () => modes.has(1),
    peekScrolled: (): readonly string[] => scrolled,
    takeScrolled() {
      const taken = { lines: scrolled, dropped };
      scrolled = [];
      dropped = 0;
      return taken;
    },
    resize(next: ScreenSize) {
      ({ columns, rows } = next);
      const current = buffer;
      for (const one of [main, alternate]) {
        buffer = one;
        keep(resizeBuffer(one, rows, columns));
      }
      buffer = current;
    },
    paint() {
      const drawn = buffer.lines
        .slice(0, rows)
        .map(painted)
        .map((text, at) => (text ? `\x1b[${at + 1};1H${text}` : ""));
      const set = [...modes].map((mode) => `\x1b[?${mode}h`);
      const isRegion = buffer.top > 0 || buffer.bottom < rows - 1;
      const region = isRegion ? `\x1b[${buffer.top + 1};${buffer.bottom + 1}r` : "";
      const { row, column } = buffer.cursor;
      const at = `\x1b[${row + 1};${column + 1}H`;
      const rest = `${isKeypad ? "\x1b=" : ""}${isWrapping ? "" : "\x1b[?7l"}${isCursorHidden ? "\x1b[?25l" : ""}`;
      const present = styleOf(pen) ? sgrFor(styleOf(pen)) : "";
      return `${CLEARED}${drawn.join("")}${set.join("")}${region}${at}${rest}${present}`;
    },
  };
}

export type VirtualScreen = ReturnType<typeof createVirtualScreen>;
