import { synchronized } from "~/console/rendering/escapes.ts";
import { redraw } from "~/console/rendering/redraw.ts";
import { eraseAfterResize } from "~/console/rendering/reflow.ts";
import { BLANK, exactRows, joinRows, partRows, type Row, toRows } from "~/console/rendering/rows.ts";
import { gap } from "~/console/rendering/spacing.ts";

export type BlockKind = "intro" | "text" | "tools" | "note" | "code" | "changes" | "measurements" | "prompt" | "past";

export type Block = {
  kind: BlockKind;
  rows: (columns: number) => Row[];
  canMoveDown: () => boolean;
  freeze: () => void;
  resume?: (above: Row[], next: Row[]) => number;
  write?: (frame: string) => void;
};

export type ScreenOptions = {
  write: (frame: string) => void;
  size: () => { columns: number; rows: number };
  status?: (columns: number, { isQuiet }: { isQuiet: boolean }) => string | Row[] | undefined;
  keepsStatus?: () => boolean;
  isLive?: () => boolean;
};

export function printedRows(kind: BlockKind, text: string, columns: number) {
  if (kind === "code" || kind === "past") return exactRows(text, columns);
  return kind === "measurements" ? partRows(text, columns) : toRows(text, columns);
}

const spacedAs = (kind: BlockKind) => (kind === "code" ? "note" : kind);

export function linesBetween(above: BlockKind | undefined, kind: BlockKind, { rows, isAfterMessage }: Spacing) {
  if (above === undefined) return 0;
  const [extra] = gap(rows);
  if (kind === "prompt" && isAfterMessage && extra !== undefined) return 2;
  if (above === "changes" && kind === "measurements") return gap(rows).length;
  return spacedAs(above) === spacedAs(kind) ? 0 : 1;
}

type Spacing = { rows: number; isAfterMessage: boolean };

export function createScreen(options: ScreenOptions) {
  const { write, size, status = () => undefined, keepsStatus = () => false, isLive = () => true } = options;
  let block: Block | undefined;
  let drawn: Row[] = [];
  let scrolledOff: Row[] = [];
  let drawnColumns = 0;
  let above: BlockKind | undefined;
  let held: Timer | undefined;
  let hasMessage = false;

  function compose(columns: number, withStatus: boolean) {
    const body = block?.rows(columns) ?? [];
    const rows = body.length > 0 && above ? [BLANK, ...body] : body;
    const line = withStatus ? status(columns, { isQuiet: held !== undefined }) : undefined;
    if (line === undefined) return rows;
    return [
      ...rows,
      ...(above || rows.length > 0 ? [BLANK] : []),
      ...(typeof line === "string" ? toRows(line, columns) : line),
    ];
  }

  const writeFrame = (output: string) => {
    if (output) (block?.write ?? write)(synchronized(output));
  };

  function reflow(screen: { columns: number; rows: number }, withStatus: boolean) {
    if (screen.columns === drawnColumns) return "";
    const erased = drawn.length > 0 ? eraseAfterResize(drawn, screen) : { output: "", unreachable: 0 };
    const printed = [...scrolledOff, ...drawn.slice(0, erased.unreachable)];
    drawn = [];
    drawnColumns = screen.columns;
    if (printed.length > 0) {
      const next = compose(screen.columns, withStatus);
      const start = block?.resume?.(printed, next) ?? printed.length;
      scrolledOff = next.slice(0, Math.min(start, next.length - 1));
    }
    return erased.output;
  }

  function forget() {
    drawn = [];
    scrolledOff = [];
  }

  function redrawn(withStatus: boolean, ending = "") {
    const screen = size();
    const lead = reflow(screen, withStatus);
    const frame = redraw(drawn, compose(screen.columns, withStatus).slice(scrolledOff.length), screen);
    drawn = frame.drawn.some((row) => row.text) ? frame.drawn : [];
    return lead + frame.output + (drawn.length > 0 ? ending : "");
  }

  function paint(withStatus = true, ending = "") {
    if (isLive()) writeFrame(redrawn(withStatus, ending));
    else drawn = [];
  }

  function erase() {
    const screen = size();
    const lead = reflow(screen, false);
    const unreachable = Math.max(0, drawn.length - screen.rows);
    const output = lead + redraw(drawn, [], screen).output;
    scrolledOff = [...scrolledOff, ...drawn.slice(0, unreachable)];
    drawn = [];
    return output;
  }

  function printUnprinted() {
    const screen = size();
    reflow(screen, false);
    const rows = compose(screen.columns, false).slice(scrolledOff.length);
    if (!block || !rows.some((row) => row.text)) return;
    const text = joinRows(rows);
    (block.write ?? write)(`${text}\n`);
    above = block.kind;
  }

  function settle() {
    forget();
    above = block?.kind ?? above;
    block?.freeze();
    return "\n";
  }

  function commit() {
    clear();
    if (keepsStatus()) paint();
  }

  function clear() {
    paint(false, "\n");
    if (!isLive()) printUnprinted();
    if (!block) return;
    if (drawn.length > 0 || scrolledOff.length > 0) above = block.kind;
    forget();
    block.freeze();
    block = undefined;
  }

  const mustStayAbove = () => block !== undefined && !block.canMoveDown();

  function holdStatus(milliseconds: number) {
    clearTimeout(held);
    held = setTimeout(() => {
      held = undefined;
      paint();
    }, milliseconds);
  }

  return {
    holdStatus,
    paint: () => paint(),
    commit,
    clear,
    suspend: () => writeFrame(erase()),
    shows: (candidate: Block) => block === candidate,
    isAfterMessage: () => hasMessage,
    rowsAbove: () => (above ? 1 : 0),
    hasSentMessage() {
      hasMessage = true;
    },
    overflows: (candidate: Block) => block === candidate && (scrolledOff.length > 0 || drawn.length > size().rows),
    open(next: Block) {
      if (block === next) return;
      if (block) commit();
      block = next;
    },
    print(kind: BlockKind, text: string) {
      if (!isLive() && mustStayAbove()) clear();
      const staysAbove = mustStayAbove();
      const isTooTall = scrolledOff.length > 0 || drawn.length > size().rows;
      let output = "";
      const isKept = drawn.length > 0 && (staysAbove || isTooTall);
      if (isKept) paint(false);
      if (isKept && drawn.length > 0) output = settle();
      else if (drawn.length > 0) output = erase();
      else if (staysAbove) block!.freeze();
      const { columns, rows } = size();
      const blank = "\n".repeat(linesBetween(above, kind, { rows, isAfterMessage: hasMessage }));
      above = kind;
      if (kind === "prompt") hasMessage = true;
      const printed = `${output}${blank}${joinRows(printedRows(kind, text, columns)) || text}\n`;
      if (block?.write || !isLive()) {
        write(synchronized(printed));
        paint();
      } else write(synchronized(printed + redrawn(true)));
    },
  };
}

export type Screen = ReturnType<typeof createScreen>;
