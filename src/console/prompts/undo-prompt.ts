import { type Key, typed } from "~/console/prompts/keys.ts";
import type { Prompt } from "~/console/prompts/prompt.ts";
import { cut } from "~/console/rendering/cut.ts";
import type { Palette } from "~/console/rendering/palette.ts";
import { counted } from "~/support/counted.ts";
import { keyed } from "~/console/rendering/key-names.ts";
import { keyLines, keyRoom } from "~/console/rendering/key-rows.ts";
import { gap, nothingAround } from "~/console/rendering/spacing.ts";

export type UndoRow = { what: string; path: string; detail: string } & (
  { kind: "ready" | "leftAlone" } | { kind: "doubted"; effect: string }
);

export type UndoPage = { title: string; rows: UndoRow[]; notes: string[]; passes: boolean; hasOlder: boolean };

export type UndoPages = { undo?: UndoPage; back?: UndoPage; start: "undo" | "back"; empty: string };

export type UndoAnswer =
  { kind: "apply"; page: "undo" | "back"; includesChanged: boolean } | { kind: "older" } | { kind: "close" };

const isReady = (row: UndoRow) => row.kind === "ready";

const MOST_ROWS = 15;
const ROWS_AROUND_FILES = 8;

export function undoPrompt(
  pages: UndoPages,
  palette: Palette,
  rows: () => number,
  around: () => number = nothingAround,
): Prompt<UndoAnswer> {
  let shown = pages.start;
  let includesChanged = false;
  let first = 0;

  const page = () => pages[shown];
  const readyCount = () =>
    page()?.rows.filter((row) => row.kind === "ready" || (includesChanged && row.kind === "doubted")).length ?? 0;
  const offersOlder = () => page()?.hasOlder === true && !page()!.passes && !page()!.rows.some(isReady);
  const most = () => Math.max(1, Math.min(MOST_ROWS, rows() - ROWS_AROUND_FILES - gap(rows()).length * 2 - around()));

  function detailOf(row: UndoRow) {
    switch (row.kind) {
      case "ready":
      case "leftAlone":
        return row.detail;
      case "doubted":
        return `${row.detail}, ${includesChanged ? row.effect : "left alone"}`;
    }
  }

  function fileLines(files: UndoRow[], columns: number) {
    const start = Math.max(0, Math.min(first, files.length - most()));
    const visible = files.slice(start, start + most());
    const lines = visible.map((row) => {
      const detail = detailOf(row);
      const name = cut(row.path, Math.max(8, columns - 13 - Bun.stringWidth(detail)));
      const paint = row.kind === "ready" || includesChanged ? palette.muted : palette.dim;
      return `  ${paint(`${row.what.padEnd(8)} ${name}`)}  ${palette.dim(detail)}`;
    });
    if (files.length > visible.length) lines.push(palette.dim(`  … ${files.length - visible.length} more`));
    return lines;
  }

  function footer() {
    const count = readyCount();
    const hasDoubts = page()?.rows.some((row) => row.kind === "doubted") === true;
    const step = page()?.passes === true ? ["enter goes to the run before"] : [];
    const enter = count > 0 ? [`enter puts ${counted(count, "file")} back`] : step;
    const include = hasDoubts ? [includesChanged ? "i leaves them alone" : "i includes files left alone"] : [];
    const other = shown === "undo" ? (pages.back ? ["r takes back your last undo"] : []) : ["r goes to undo"];
    const older = offersOlder() ? ["o goes to the run before"] : [];
    return [...enter, ...include, ...older, ...other, "esc closes"].join(" · ");
  }

  function pressLetter(letter: string) {
    if (letter === "i") includesChanged = !includesChanged;
    if (letter !== "r" || (shown === "undo" && !pages.back)) return;
    shown = shown === "undo" ? "back" : "undo";
    includesChanged = false;
    first = 0;
  }

  function press(key: Key) {
    if (key.name === "escape") return { answer: { kind: "close" } as const };
    if (key.name === "up" || key.name === "down") {
      const last = Math.max(0, (page()?.rows.length ?? 0) - most());
      first = Math.max(0, Math.min(last, first + (key.name === "up" ? -1 : 1)));
    }
    if (typed(key) === "o" && offersOlder()) {
      return { answer: { kind: "older" } as const };
    }
    for (const letter of typed(key) ?? "") pressLetter(letter);
    if (key.name === "enter" && (readyCount() > 0 || page()?.passes === true)) {
      return { answer: { kind: "apply", page: shown, includesChanged } as const };
    }
    return undefined;
  }

  return {
    takesEscape: true,
    press,
    lines(columns) {
      const current = page();
      const apart = gap(rows());
      const body = current
        ? [
            palette.text(cut(current.title, columns)),
            ...apart,
            ...fileLines(current.rows, columns),
            ...current.notes.map((note) => palette.dim(cut(note, columns))),
          ]
        : [palette.text(cut(pages.empty, columns))];
      const help = keyLines(footer(), columns, keyRoom(rows()));
      return [...body, ...apart, ...help.map((line) => keyed(line, palette))];
    },
  };
}
