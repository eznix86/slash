export type Row = { text: string; continued: boolean };

export type Wrapping = { indent?: number };

export const BLANK: Row = { text: "", continued: false };

const BETWEEN = " · ";
const LEAD = /^\s*(?:(?:[●•✗⚠✓›·├└│*-]|\d+\.) )?/;
const CODE_LINE = /^\s*[│|] /;
const SENT_COMMAND = /^› +!/;
const CURSOR_ON = "\x1b[7m";
const graphemes = new Intl.Segmenter();

type Cell = { start: number; end: number; isSpace: boolean };

function cellsOf(line: string) {
  const plain = Bun.stripANSI(line);
  const cursorAt = line.indexOf(CURSOR_ON);
  const cursor = cursorAt < 0 ? -1 : Bun.stringWidth(Bun.stripANSI(line.slice(0, cursorAt)));
  let start = 0;
  return [...graphemes.segment(plain)].map(({ segment }): Cell => {
    const cell = { start, end: start + Bun.stringWidth(segment), isSpace: segment === " " && start !== cursor };
    start = cell.end;
    return cell;
  });
}

function hangOf(line: string, columns: number, indent?: number) {
  if (indent !== undefined) return Math.min(indent, columns - 1);
  return Math.min(Bun.stringWidth(LEAD.exec(Bun.stripANSI(line))![0]), Math.floor(columns / 2));
}

function wordEnd(cells: Cell[], at: number) {
  let end = at;
  while (end < cells.length && !cells[end]!.isSpace) end++;
  return end;
}

function breakIn(cells: Cell[], from: number, past: number, room: number) {
  let space = past;
  while (space > from && !cells[space]!.isSpace) space--;
  let end = space;
  while (end > from && cells[end - 1]!.isSpace) end--;
  if (end === from) return undefined;
  let next = space;
  while (cells[next]?.isSpace) next++;
  const after = wordEnd(cells, next);
  const isTooLong = after > next && cells[after - 1]!.end - cells[next]!.start > room;
  return isTooLong ? undefined : { end, next };
}

function wrapLine(line: string, columns: number, indent?: number): Row[] {
  if (Bun.stringWidth(line) <= columns) return [{ text: line, continued: false }];
  const cells = cellsOf(line);
  const hang = hangOf(line, columns, indent);
  const rows: Row[] = [];
  let from = 0;
  let lead = 0;
  let continued = false;
  while (from < cells.length) {
    const limit = cells[from]!.start + columns - lead;
    let past = from;
    while (past < cells.length && cells[past]!.end <= limit) past++;
    past = Math.max(past, from + 1);
    const word = past < cells.length ? breakIn(cells, from, past, columns - hang) : undefined;
    const end = word?.end ?? past;
    const piece = Bun.sliceAnsi(line, cells[from]!.start, cells[end - 1]!.end);
    rows.push({ text: `${" ".repeat(lead)}${piece}`, continued });
    from = word?.next ?? past;
    continued = !word;
    lead = word ? hang : 0;
  }
  return rows;
}

const linesOf = (rendered: string) => rendered.replace(/\n+$/, "").replaceAll("\t", "    ").split("\n");

export function toRows(rendered: string, columns: number, { indent }: Wrapping = {}): Row[] {
  if (!rendered.trim()) return [];
  const width = Math.max(1, columns);
  return linesOf(rendered).flatMap((line) =>
    SENT_COMMAND.test(Bun.stripANSI(line)) ? exactLine(line, width) : wrapLine(line, width, indent),
  );
}

function exactLine(line: string, columns: number): Row[] {
  return Bun.wrapAnsi(line, columns, { hard: true, wordWrap: false, trim: false })
    .split("\n")
    .map((text, index) => ({ text, continued: index > 0 }));
}

export function exactRows(rendered: string, columns: number): Row[] {
  if (!rendered.trim()) return [];
  return linesOf(rendered).flatMap((line) => exactLine(line, Math.max(1, columns)));
}

export function answerRows(rendered: string, columns: number): Row[] {
  if (!rendered.trim()) return [];
  const width = Math.max(1, columns);
  return linesOf(rendered).flatMap((line) =>
    CODE_LINE.test(Bun.stripANSI(line)) ? exactLine(line, width) : wrapLine(line, width),
  );
}

export function blockRows(lines: readonly string[], columns: number): Row[] {
  return lines.flatMap((line) => (line ? toRows(line, columns) : [BLANK]));
}

function partsOf(line: string) {
  const plain = Bun.stripANSI(line);
  let start = 0;
  return plain.split(BETWEEN).map((part) => {
    const span = { start, end: start + Bun.stringWidth(part) };
    start = span.end + BETWEEN.length;
    return span;
  });
}

function partLine(line: string, columns: number): Row[] {
  if (Bun.stringWidth(line) <= columns) return [{ text: line, continued: false }];
  const hang = hangOf(line, columns);
  const under = " ".repeat(hang);
  const rows: Row[] = [];
  let taken = 0;
  for (const { start, end } of partsOf(line)) {
    const last = rows.at(-1);
    const joined = last && `${last.text}${Bun.sliceAnsi(line, taken, end)}`;
    const isTooLong = end - start > columns - hang;
    taken = end;
    if (last && joined && (isTooLong || Bun.stringWidth(joined) <= columns)) {
      const [first, ...more] = toRows(joined, columns, { indent: hang });
      rows.splice(-1, 1, { ...first!, continued: last.continued }, ...more);
    } else {
      const lead = rows.length > 0 ? under : "";
      rows.push(...toRows(`${lead}${Bun.sliceAnsi(line, start, end)}`, columns, { indent: hang }));
    }
  }
  return rows;
}

export function partRows(rendered: string, columns: number): Row[] {
  if (!rendered.trim()) return [];
  return linesOf(rendered).flatMap((line) => partLine(line, Math.max(1, columns)));
}

export function joinRows(rows: Row[]) {
  return rows.map((row, index) => (index === 0 || row.continued ? "" : "\n") + row.text).join("");
}

export function wrapped(text: string, columns: number) {
  return text.trim() ? `${joinRows(toRows(text, columns))}${/\n*$/.exec(text)![0]}` : text;
}

export function forStream(text: string, { isTTY, columns }: { isTTY?: boolean; columns?: number }) {
  return isTTY ? wrapped(text, columns || 80) : text;
}
