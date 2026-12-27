import { isNumber, isRecord, isText } from "~/support/guards.ts";
import type { Change, Lines } from "~/undo/changes.ts";
import type { Run } from "~/undo/history.ts";

export type ChangedFile =
  { kind: "changed" | "new" | "deleted"; path: string; lines?: Lines } | { kind: "notKept"; path: string };

export type ChangedFiles = { count: number; lines: Lines; isUndoable: boolean; rows: ChangedFile[] };

export const MOST_ROWS = 5;

function fileOf({ path, before, after, lines }: Change): ChangedFile {
  const kind = before.kind === "absent" ? "new" : after.kind === "absent" ? "deleted" : "changed";
  return { kind, path, ...(lines && { lines }) };
}

const linesOf = (file: ChangedFile) => (file.kind === "notKept" ? undefined : file.lines);

const sizeOf = (file: ChangedFile) => (linesOf(file)?.added ?? 0) + (linesOf(file)?.removed ?? 0);

export function changedFiles(run: Run, { hasNeighbors }: { hasNeighbors: boolean }): ChangedFiles | undefined {
  const { changes, skipped, isShared, isInterrupted, reach } = run;
  if (isShared || isInterrupted || reach === "partial" || changes.some((change) => change.doubt)) return undefined;
  const files = [...changes.map(fileOf), ...skipped.map((path): ChangedFile => ({ kind: "notKept", path }))];
  if (files.length === 0) return undefined;
  const lines = { added: 0, removed: 0 };
  for (const file of files) {
    lines.added += linesOf(file)?.added ?? 0;
    lines.removed += linesOf(file)?.removed ?? 0;
  }
  const rows = files.toSorted((a, b) => sizeOf(b) - sizeOf(a) || a.path.localeCompare(b.path)).slice(0, MOST_ROWS);
  return { count: files.length, lines, isUndoable: skipped.length === 0 && !hasNeighbors, rows };
}

const isLines = (value: unknown): value is Lines => isRecord(value) && isNumber(value.added) && isNumber(value.removed);

function isChangedFile(value: unknown): value is ChangedFile {
  if (!isRecord(value) || !isText(value.path)) return false;
  switch (value.kind) {
    case "notKept":
      return true;
    case "changed":
    case "new":
    case "deleted":
      return value.lines === undefined || isLines(value.lines);
    default:
      return false;
  }
}

export const isChangedFiles = (value: unknown): value is ChangedFiles =>
  isRecord(value) &&
  isNumber(value.count) &&
  isLines(value.lines) &&
  typeof value.isUndoable === "boolean" &&
  Array.isArray(value.rows) &&
  value.rows.every(isChangedFile);
