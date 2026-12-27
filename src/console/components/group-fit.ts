import { liveTail } from "~/console/components/command-details.ts";
import type { ToolCall } from "~/console/components/tool-group.ts";
import type { Palette } from "~/console/rendering/palette.ts";
import type { Row } from "~/console/rendering/rows.ts";
import { counted } from "~/support/counted.ts";

export type Section = { call: ToolCall | undefined; rows: Row[]; output?: { rows: Row[]; trunk: string } };

const ROWS_AROUND_GROUP = 4;
const LEAST_TAIL = 3;

export function fitted(sections: readonly Section[], height: number, palette: Palette): Section[] {
  const isMoving = sections.some(({ call }) => call?.state === "running");
  const budget = isMoving ? height - ROWS_AROUND_GROUP : Infinity;
  const size = ({ rows, output }: Section) => rows.length + Math.min(output?.rows.length ?? 0, LEAST_TAIL + 1);
  const total = (list: readonly Section[]) => list.reduce((sum, section) => sum + size(section), 0);

  let next = shrunk(sections, total(sections) - budget, (call) => "changes" in call && call.changes !== undefined);
  next = shrunk(next, total(next) - budget, () => true);
  next = folded(next, total(next) - budget, palette);
  next = clipped(next, total(next) - budget);
  const most = LEAST_TAIL + Math.max(0, budget - total(next));
  return next.map((section) => (section.output ? withTail(section, section.output, most, palette) : section));
}

function withTail(section: Section, output: NonNullable<Section["output"]>, most: number, palette: Palette) {
  const texts = output.rows.map((row) => row.text);
  const tail = liveTail(texts, most, output.trunk, palette).map((text) => ({ text, continued: false }));
  return { call: section.call, rows: [...section.rows, ...tail] };
}

const isSettledCall = (call: ToolCall | undefined): call is ToolCall => call !== undefined && call.state !== "running";

function shrunk(sections: readonly Section[], excess: number, chosen: (call: ToolCall) => boolean) {
  let left = excess;
  return sections.map((section) => {
    if (left <= 0 || !isSettledCall(section.call) || !chosen(section.call) || section.rows.length < 2) return section;
    left -= section.rows.length - 1;
    return { ...section, rows: section.rows.slice(0, 1) };
  });
}

function folded(sections: readonly Section[], excess: number, palette: Palette) {
  if (excess <= 0) return [...sections];
  let left = excess + 1;
  const gone = new Set<Section>();
  for (const section of sections) {
    if (left <= 0) break;
    if (!isSettledCall(section.call)) continue;
    gone.add(section);
    left -= section.rows.length;
  }
  if (gone.size === 0) return [...sections];
  const text = palette.dim(`├ … ${counted(gone.size, "earlier call")}`);
  const marker: Section = { call: undefined, rows: [{ text, continued: false }] };
  const at = sections.findIndex((section) => gone.has(section));
  return sections.toSpliced(at, 0, marker).filter((section) => !gone.has(section));
}

function clipped(sections: Section[], excess: number) {
  let left = excess;
  return sections.map((section) => {
    if (left <= 0 || section.call?.state !== "running" || section.rows.length < 2) return section;
    const kept = Math.max(1, section.rows.length - left);
    left -= section.rows.length - kept;
    return { ...section, rows: section.rows.slice(0, kept) };
  });
}
