import { clean } from "~/console/rendering/clean.ts";
import { counted } from "~/support/counted.ts";

const FIRST = 20;
const LAST = 80;

export type Output = { text: string; droppedLines: number; isWhole?: boolean };

export type OutputLine = { kind: "output" | "more"; text: string };

export function outputLines({ text, droppedLines, isWhole }: Output): OutputLine[] {
  const lines = text
    .replace(/\r\n/g, "\n")
    .replace(/\n$/, "")
    .split("\n")
    .map((line) => clean(line.split("\r").findLast(Boolean) ?? ""));
  if (lines.length === 1 && !lines[0] && droppedLines === 0) return [];
  const kept = lines.map((line): OutputLine => ({ kind: "output", text: line }));
  const hidden = droppedLines + (isWhole ? 0 : Math.max(0, lines.length - FIRST - LAST));
  if (hidden === 0) return kept;
  const more: OutputLine = { kind: "more", text: `… ${counted(hidden, "line")} more` };
  if (droppedLines > 0) return [more, ...kept.slice(-(FIRST + LAST))];
  return [...kept.slice(0, FIRST), more, ...kept.slice(-LAST)];
}
