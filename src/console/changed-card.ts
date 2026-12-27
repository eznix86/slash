import { clean } from "~/console/rendering/clean.ts";
import { cutStart } from "~/console/rendering/cut.ts";
import { flatten } from "~/console/rendering/one-line.ts";
import type { Palette } from "~/console/rendering/palette.ts";
import { counted } from "~/support/counted.ts";
import type { ChangedFile, ChangedFiles } from "~/undo/changed-files.ts";
import type { Lines } from "~/undo/changes.ts";

export type CardStyle = { palette: Palette; columns: number; undo: string };

const SHORTEST_PATH = 8;

function countsOf(lines: Lines | undefined, { added, removed, dim }: Palette) {
  if (!lines) return "";
  const plus = lines.added > 0 ? ` ${added(`+${lines.added}`)}` : "";
  const minus = lines.removed > 0 ? `${dim(" ")}${removed(`-${lines.removed}`)}` : "";
  return `${plus}${minus}`;
}

function tailOf(file: ChangedFile, palette: Palette) {
  switch (file.kind) {
    case "notKept":
      return "";
    case "new":
    case "deleted":
      return `${palette.dim(` ${file.kind}`)}${countsOf(file.lines, palette)}`;
    case "changed":
      return countsOf(file.lines, palette);
    default:
      return file satisfies never;
  }
}

function fileRow(lead: string, file: ChangedFile, tail: string, { palette, columns }: CardStyle) {
  const room = columns - Bun.stringWidth(lead) - Bun.stringWidth(tail);
  const path = cutStart(flatten(clean(file.path)), Math.max(SHORTEST_PATH, room));
  return `${palette.dim(lead)}${palette.muted(path)}${tail}`;
}

function withUndo(head: string, { isUndoable }: ChangedFiles, { palette, columns, undo }: CardStyle) {
  if (!isUndoable) return [head];
  const hint = `${undo} takes it back`;
  const joined = `${head}${palette.dim(` · ${hint}`)}`;
  return Bun.stringWidth(joined) <= columns ? [joined] : [head, palette.dim(`  ${hint}`)];
}

export function changedCard(changed: ChangedFiles, style: CardStyle) {
  const { palette } = style;
  const { count, lines, rows } = changed;
  const [only] = rows;
  if (count === 1 && only) {
    const word = only.kind === "changed" || only.kind === "notKept" ? palette.dim(" changed") : "";
    const head = fileRow("● ", only, `${word}${tailOf(only, palette)}`, style);
    return withUndo(head, changed, style).join("\n");
  }
  const head = `${palette.dim(`● ${counted(count, "file")} changed`)}${countsOf(lines, palette)}`;
  const more = count - rows.length;
  return [
    ...withUndo(head, changed, style),
    ...rows.map((file) => fileRow("  ", file, tailOf(file, palette), style)),
    ...(more > 0 ? [palette.dim(`  … ${counted(more, "more file")}`)] : []),
  ].join("\n");
}
