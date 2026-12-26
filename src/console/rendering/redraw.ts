import { cursorUp, ERASE_TO_LINE_END, ERASE_TO_SCREEN_END } from "~/console/rendering/escapes.ts";
import type { Row } from "~/console/rendering/rows.ts";

type Screen = { columns: number; rows: number };

export function redraw(drawn: Row[], next: Row[], screen: Screen) {
  let changed = 0;
  while (changed < drawn.length && changed < next.length && isSame(drawn[changed]!, next[changed]!)) changed++;
  if (changed === drawn.length && changed === next.length) return { output: "", drawn };

  const top = Math.max(0, drawn.length - screen.rows);
  const start = Math.max(top, Math.min(changed, drawn.length - 1, next.length - 1));
  const rows = [...next];
  while (rows.length <= start) rows.push({ text: "", continued: false });

  let output = `\r${cursorUp(drawn.length - 1 - start)}`;
  const fills = (row: Row) => Bun.stringWidth(row.text) >= screen.columns;
  for (let index = start; index < rows.length; index++) {
    const row = rows[index]!;
    if (index > start && !row.continued) output += "\n";
    output += row.text;
    if (!fills(row)) output += ERASE_TO_LINE_END;
  }
  if (rows.length < drawn.length || drawn.length === 0) {
    output += fills(rows.at(-1)!) ? `\n${ERASE_TO_SCREEN_END}${cursorUp(1)}` : ERASE_TO_SCREEN_END;
  }
  return { output, drawn: rows };
}

function isSame(left: Row, right: Row) {
  return left.text === right.text && left.continued === right.continued;
}
