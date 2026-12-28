import { BLANK, type Row } from "~/console/rendering/rows.ts";
import { type Block, type BlockKind, linesBetween, printedRows, type Screen } from "~/console/rendering/screen.ts";

export const KEPT_ROWS = 2000;

export type PagedOptions = {
  size: () => { columns: number; rows: number };
  repaint: () => void;
  kept?: number;
};

export function createPagedScreen({ size, repaint, kept = KEPT_ROWS }: PagedOptions) {
  const done: Row[] = [];
  let block: Block | undefined;
  let above: BlockKind | undefined;

  let hasMessage = false;
  const columns = () => size().columns;

  function after(kind: BlockKind, added: Row[]) {
    if (added.length === 0) return [];
    const blanks = linesBetween(above, kind, { rows: size().rows, isAfterMessage: hasMessage });
    return [...Array<Row>(blanks).fill(BLANK), ...added];
  }

  function keep(kind: BlockKind, rows: Row[]) {
    if (rows.length === 0) return;
    const added = after(kind, rows);
    for (const row of added) done.push(row);
    if (done.length > kept) done.splice(0, done.length - kept);
    above = kind;
    if (kind === "prompt") hasMessage = true;
  }

  function commit() {
    if (!block) return;
    keep(block.kind, block.rows(columns()));
    block.freeze();
    block = undefined;
  }

  const screen: Screen = {
    holdStatus() {},
    paint: repaint,
    commit,
    clear: commit,
    suspend() {},
    shows: (candidate) => block === candidate,
    overflows: () => false,
    isAfterMessage: () => hasMessage,
    rowsAbove: () => (above ? 1 : 0),
    hasSentMessage() {
      hasMessage = true;
    },
    open(next) {
      if (block === next) return;
      commit();
      block = next;
    },
    print(kind, text) {
      if (block && !block.canMoveDown()) commit();
      keep(kind, printedRows(kind, text, columns()));
      repaint();
    },
  };

  return {
    screen,
    rows: () => (block ? [...done, ...after(block.kind, block.rows(columns()))] : done),
  };
}
