import { typed } from "~/console/prompts/keys.ts";
import { step } from "~/console/prompts/list.ts";
import type { Prompt } from "~/console/prompts/prompt.ts";
import { clean } from "~/console/rendering/clean.ts";
import { cut } from "~/console/rendering/cut.ts";
import type { Palette } from "~/console/rendering/palette.ts";
import { keyed } from "~/console/rendering/key-names.ts";
import { keyLines, keyRoom } from "~/console/rendering/key-rows.ts";
import { toRows } from "~/console/rendering/rows.ts";
import { gap, nothingAround } from "~/console/rendering/spacing.ts";

export type SettingRow<Name extends string = string> = {
  kind: "switch" | "choice" | "both";
  name: Name;
  text: string;
  value: string;
  note?: string;
  group?: string;
};

export type SettingsSource<Name extends string> = {
  title?: string;
  help?: string;
  rows: () => readonly SettingRow<Name>[];
  problem: () => string | undefined;
  toggle: (name: Name) => void;
};

export type SettingsAnswer<Name extends string> = { kind: "open"; name: Name } | { kind: "closed" };

const HELP = "↑↓ select · enter or space change · esc close";
const ROWS_AROUND_SETTINGS = 3;

type Width = { widest: number; columns: number };

export type Line = { text: string; row?: number; isHeading?: true };

export function inView(lines: Line[], selected: number, most: number): Line[] {
  const from = lines.findIndex((line) => line.row === selected);
  const size = lines.findLastIndex((line) => line.row === selected) - from + 1;
  const above = Math.floor(Math.max(0, most - size) / 2);
  const first = Math.max(0, Math.min(from - above, lines.length - most));
  const heading = lines.findLastIndex((line, index) => line.isHeading && index < from);
  if (heading < 0 || heading >= first || most <= size) return lines.slice(first, first + most);
  return [lines[heading]!, ...inView(lines.slice(heading + 1), selected, most - 1)];
}

export function settingsPrompt<Name extends string>(
  source: SettingsSource<Name>,
  at: Name,
  palette: Palette,
  windowRows: () => number,
  around: () => number = nothingAround,
): Prompt<SettingsAnswer<Name>> {
  let selected = Math.max(
    0,
    source.rows().findIndex((row) => row.name === at),
  );

  function rowLines(row: SettingRow<Name>, index: number, { widest, columns }: Width): Line[] {
    const name = cut(row.text, columns - 2);
    const isSelected = index === selected;
    const marked = isSelected ? palette.strong(`› ${name.padEnd(widest)}`) : palette.muted(`  ${name.padEnd(widest)}`);
    const value = clean(row.value);
    const isBeside = Bun.stringWidth(value) <= columns - widest - 4;
    const below = (text: string, paint: Palette["text"]) =>
      toRows(text, columns - 4).map((one) => paint(`    ${one.text}`));
    const under = isBeside ? [] : below(value, palette.text);
    const note = isSelected && row.note !== undefined ? below(row.note, palette.dim) : [];
    const first = isBeside
      ? `${marked}  ${palette.text(value)}`
      : isSelected
        ? palette.strong(`› ${name}`)
        : palette.muted(`  ${name}`);
    return [first, ...under, ...note].map((text) => ({ text, row: index }));
  }

  function allLines(rows: readonly SettingRow<Name>[], apart: readonly string[], columns: number) {
    const widest = Math.max(...rows.map((row) => row.text.length));
    return rows.flatMap((row, index): Line[] => {
      const lines = rowLines(row, index, { widest, columns });
      if (row.group === undefined || row.group === rows[index - 1]?.group) return lines;
      const blank = index > 0 ? apart.map((text): Line => ({ text })) : [];
      return [...blank, { text: palette.dim(cut(row.group, columns)), isHeading: true }, ...lines];
    });
  }

  return {
    takesEscape: true,
    lines(columns) {
      const rows = source.rows();
      const problem = source.problem();
      const height = windowRows();
      const apart = gap(height);
      const help = keyLines(source.help ?? HELP, columns, keyRoom(height));
      const fixed = ROWS_AROUND_SETTINGS + apart.length * 2 + around() + help.length - 1 + (problem ? 1 : 0);
      const every = allLines(rows, apart, columns);
      const listed = inView(every, selected, Math.max(1, height - fixed));
      const linesOfRow = (lines: Line[], row: number) => lines.filter((line) => line.row === row).length;
      const whole = new Set(rows.keys().filter((row) => linesOfRow(listed, row) === linesOfRow(every, row)));
      const hidden = rows.length - whole.size;
      return [
        palette.text(cut(source.title ?? "Settings", columns)),
        ...apart,
        ...listed.map(({ text, row }) => (row === undefined || row === selected || whole.has(row) ? text : "")),
        ...(hidden > 0 ? [palette.dim(`  … ${hidden} more`)] : []),
        ...(problem ? [palette.text(cut(clean(problem), columns))] : []),
        ...apart,
        ...help.map((line) => keyed(line, palette)),
      ];
    },
    press(key) {
      const rows = source.rows();
      if (key.name === "escape") return { answer: { kind: "closed" } };
      if (key.name === "up" || key.name === "down") {
        selected = step(selected, key.name === "up" ? -1 : 1, rows.length);
      }
      const row = rows[selected]!;
      const isSpace = typed(key) === " ";
      if (key.name !== "enter" && !isSpace) return undefined;
      const opens = row.kind === "choice" || (row.kind === "both" && !isSpace);
      if (opens) return { answer: { kind: "open", name: row.name } };
      source.toggle(row.name);
      return undefined;
    },
  };
}
