import { type Row, toRows } from "~/console/rendering/rows.ts";
import type { Block, BlockKind, Screen } from "~/console/rendering/screen.ts";

const BLANK: Row = { text: "", continued: false };
export const KEPT_ROWS = 2000;

export type PagedOptions = { columns: () => number; repaint: () => void; kept?: number };

export function createPagedScreen({ columns, repaint, kept = KEPT_ROWS }: PagedOptions) {
  const done: Row[] = [];
  let block: Block | undefined;
  let above: BlockKind | undefined;

  const after = (kind: BlockKind, rows: Row[]) =>
    rows.length === 0 ? [] : [...(above && above !== kind ? [BLANK] : []), ...rows];

  function keep(kind: BlockKind, rows: Row[]) {
    if (rows.length === 0) return;
    const added = after(kind, rows);
    for (const row of added) done.push(row);
    if (done.length > kept) done.splice(0, done.length - kept);
    above = kind;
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
    reshape(change) {
      change();
      repaint();
    },
    open(next) {
      if (block === next) return;
      commit();
      block = next;
    },
    print(kind, text) {
      commit();
      keep(kind, toRows(text, columns()));
      repaint();
    },
  };

  return {
    screen,
    rows: () => (block ? [...done, ...after(block.kind, block.rows(columns()))] : done),
  };
}
