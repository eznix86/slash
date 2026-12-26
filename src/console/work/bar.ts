import { COMMAND_NAME } from "~/config/name.ts";
import { cut } from "~/console/rendering/cut.ts";
import { type WorkCounts, type WorkKind, WORK_WORDS } from "~/console/work/kinds.ts";
import { counted } from "~/support/counted.ts";

const INDENT = "  ";
const OPEN = "↓ open";
const LEAST_GAP = 4;

export type UpdateNotice = { kind: "ready" | "out"; version: string };

function updateWords({ kind, version }: UpdateNotice) {
  switch (kind) {
    case "ready":
      return `v${version} ready · next launch`;
    case "out":
      return `v${version} is out · ${COMMAND_NAME} update`;
    default:
      return kind satisfies never;
  }
}

function spread(line: string, right: string, columns: number) {
  const gap = columns - 1 - Bun.stringWidth(line) - Bun.stringWidth(right);
  return gap >= LEAST_GAP ? `${line}${" ".repeat(gap)}${right}` : undefined;
}

export function barLine(counts: WorkCounts, columns: number, update?: UpdateNotice) {
  const note = update && updateWords(update);
  const parts = (Object.keys(WORK_WORDS) as WorkKind[]).flatMap((kind) => {
    const words: { heading: string; noun?: string } = WORK_WORDS[kind];
    const count = counts[kind] ?? 0;
    return words.noun && count > 0 ? [counted(count, words.noun)] : [];
  });
  const waiting = counts.waiting ?? 0;
  if (waiting > 0) parts.push(`${waiting} ${waiting === 1 ? "waits" : "wait"} for you`);
  if (parts.length === 0) return note && spread(INDENT, note, columns);
  const line = `${INDENT}${parts.join(" · ")}`;
  return (
    (note && spread(line, `${note}    ${OPEN}`, columns)) ??
    spread(line, OPEN, columns) ??
    `${INDENT}${cut(parts.join(" · "), columns - INDENT.length)}`
  );
}
