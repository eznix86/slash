import { cut } from "~/console/rendering/cut.ts";
import { type WorkCounts, type WorkKind, WORK_WORDS } from "~/console/work/kinds.ts";
import { counted } from "~/support/counted.ts";

const INDENT = "  ";
const OPEN = "↓ open";
const LEAST_GAP = 4;

export function barLine(counts: WorkCounts, columns: number) {
  const parts = (Object.keys(WORK_WORDS) as WorkKind[]).flatMap((kind) => {
    const words: { heading: string; noun?: string } = WORK_WORDS[kind];
    const count = counts[kind] ?? 0;
    return words.noun && count > 0 ? [counted(count, words.noun)] : [];
  });
  const waiting = counts.waiting ?? 0;
  if (waiting > 0) parts.push(`${waiting} ${waiting === 1 ? "waits" : "wait"} for you`);
  if (parts.length === 0) return undefined;
  const line = `${INDENT}${parts.join(" · ")}`;
  const gap = columns - 1 - Bun.stringWidth(line) - Bun.stringWidth(OPEN);
  if (gap >= LEAST_GAP) return `${line}${" ".repeat(gap)}${OPEN}`;
  return `${INDENT}${cut(parts.join(" · "), columns - INDENT.length)}`;
}
