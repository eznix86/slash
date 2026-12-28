import { typed } from "~/console/prompts/keys.ts";
import { step, windowAt } from "~/console/prompts/list.ts";
import type { Prompt } from "~/console/prompts/prompt.ts";
import { clean } from "~/console/rendering/clean.ts";
import { cut } from "~/console/rendering/cut.ts";
import type { Palette } from "~/console/rendering/palette.ts";
import { keyed } from "~/console/rendering/key-names.ts";
import { keyLines, keyRoom } from "~/console/rendering/key-rows.ts";
import { gap, nothingAround } from "~/console/rendering/spacing.ts";

export type SettingRow<Name extends string = string> = {
  kind: "switch" | "choice" | "both";
  name: Name;
  text: string;
  value: string;
  note?: string;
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

  function shown(row: SettingRow<Name>, index: number, widest: number, columns: number) {
    const name = cut(row.text, columns - 2).padEnd(widest);
    const marked = index === selected ? palette.strong(`› ${name}`) : palette.muted(`  ${name}`);
    const room = columns - Bun.stringWidth(name) - 4;
    const line = room > 1 ? `${marked}  ${palette.text(cut(clean(row.value), room))}` : marked;
    if (index !== selected || row.note === undefined) return [line];
    return [line, palette.dim(`    ${cut(row.note, columns - 4)}`)];
  }

  return {
    takesEscape: true,
    lines(columns) {
      const rows = source.rows();
      const widest = Math.max(...rows.map((row) => row.text.length));
      const problem = source.problem();
      const height = windowRows();
      const apart = gap(height);
      const help = keyLines(source.help ?? HELP, columns, keyRoom(height));
      const extra = (rows[selected]?.note === undefined ? 0 : 1) + (problem ? 1 : 0);
      const fixed = ROWS_AROUND_SETTINGS + apart.length * 2 + around() + help.length - 1 + extra;
      const most = Math.max(1, height - fixed);
      const first = windowAt(selected, rows.length, most);
      const listed = rows.slice(first, first + most);
      const hidden = rows.length - listed.length;
      return [
        palette.text(cut(source.title ?? "Settings", columns)),
        ...apart,
        ...listed.flatMap((row, index) => shown(row, first + index, widest, columns)),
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
