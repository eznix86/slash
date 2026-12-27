import { cut } from "~/console/rendering/cut.ts";

const BETWEEN = " · ";

export function createHint(repaint: () => void) {
  let parts: readonly string[] | undefined;

  return {
    rows: (columns: number) => (parts ? packed(parts, columns) : []),
    show(next: readonly string[] | undefined) {
      if (next === parts) return;
      parts = next;
      repaint();
    },
  };
}

function packed(parts: readonly string[], columns: number) {
  const rows: string[] = [];
  for (const part of parts) {
    const longer = `${rows.at(-1)}${BETWEEN}${part}`;
    if (rows.length > 0 && Bun.stringWidth(longer) <= columns) rows[rows.length - 1] = longer;
    else rows.push(part);
  }
  return rows.map((row) => cut(row, columns));
}
