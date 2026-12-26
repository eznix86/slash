import { cursorUp, ERASE_TO_SCREEN_END } from "~/console/rendering/escapes.ts";
import type { Row } from "~/console/rendering/rows.ts";

export function eraseAfterResize(drawn: Row[], screen: { columns: number; rows: number }) {
  const lines: string[] = [];
  for (const { text, continued } of drawn) {
    if (continued && lines.length > 0) lines[lines.length - 1] += text;
    else lines.push(text);
  }
  const reflowed = lines.reduce((sum, line) => sum + Math.max(1, Math.ceil(Bun.stringWidth(line) / screen.columns)), 0);
  const live = Math.min(drawn.length, reflowed);
  const erased = Math.min(live, screen.rows);
  return { output: `\r${cursorUp(erased - 1)}${ERASE_TO_SCREEN_END}`, unreachable: live - erased };
}
