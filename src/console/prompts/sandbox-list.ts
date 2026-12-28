import { createCursor } from "~/console/prompts/item-list.ts";
import { typed } from "~/console/prompts/keys.ts";
import { createPressAgain } from "~/console/prompts/press-again.ts";
import type { Prompt } from "~/console/prompts/prompt.ts";
import { inView, type Line } from "~/console/prompts/settings-list.ts";
import { clean } from "~/console/rendering/clean.ts";
import { cut, cutStart } from "~/console/rendering/cut.ts";
import { keyed } from "~/console/rendering/key-names.ts";
import { keyLines, keyRoom } from "~/console/rendering/key-rows.ts";
import type { Palette } from "~/console/rendering/palette.ts";
import { toRows } from "~/console/rendering/rows.ts";
import { gap, nothingAround } from "~/console/rendering/spacing.ts";

export type SandboxKey = "enter" | "y" | "f" | "g" | "d" | "x";

export type SandboxRow = {
  id: string;
  group?: string;
  name: string;
  status: string;
  note?: string;
  under?: string;
  keys: Partial<Record<SandboxKey, string>>;
  twice?: readonly SandboxKey[];
};

export type SandboxSource = {
  rows: () => readonly SandboxRow[];
  warnings: () => readonly string[];
  said: () => string | undefined;
  press: (row: SandboxRow, key: SandboxKey) => void;
};

const LETTERS = ["y", "f", "g", "d", "x"] as const;
const ROWS_AROUND = 3;
const LONGEST_NAME = 44;
const SETTLE_MS = 300;

const againFor = (key: SandboxKey) => `press ${key} again to ${key === "x" ? "remove" : "allow"}`;

function hintOf({ keys }: SandboxRow) {
  const offered = (["enter", ...LETTERS] as const).flatMap((key) => (keys[key] ? [`${key} ${keys[key]}`] : []));
  return ["↑↓ select", ...offered, "esc close"].join(" · ");
}

type Width = { columns: number; widest: number };

export function sandboxPrompt(
  source: SandboxSource,
  at: string | undefined,
  palette: Palette,
  windowRows: () => number,
  around: () => number = nothingAround,
): Prompt<"closed"> {
  const cursor = createCursor(source.rows, (row) => row.id);
  const start = source.rows().findIndex((row) => row.id === at);
  cursor.move(Math.max(0, start));
  cursor.keep();
  const marks = createPressAgain();
  let repaint = () => {};
  let armed: { id: string; key: SandboxKey } | undefined;
  let shownId = cursor.selected().item?.id;
  let changedAt = -Infinity;

  function anchor() {
    cursor.keep();
    const id = cursor.selected().item?.id;
    if (id !== shownId) changedAt = performance.now();
    shownId = id;
  }

  const markOf = (id: string, key: SandboxKey) => `${key} ${id}`;

  function rowLines(row: SandboxRow, isSelected: boolean, { columns, widest }: Width) {
    const full = clean(row.name);
    const isMarked = armed?.id === row.id && marks.marked() === markOf(row.id, armed.key);
    const status = isMarked ? againFor(armed!.key) : clean(row.status);
    const room = columns - 4 - Bun.stringWidth(status);
    const isBeside = room >= Math.min(12, widest);
    const width = isBeside ? Math.min(widest, room) : columns - 2;
    const name = cutStart(full, width);
    const padded = `${name}${" ".repeat(Math.max(0, width - Bun.stringWidth(name)))}`;
    const marked = (text: string) => (isSelected ? palette.strong(`› ${text}`) : palette.muted(`  ${text}`));
    const below = (text: string, paint: Palette["text"]) =>
      toRows(text, columns - 4).map((one) => paint(`    ${one.text}`));
    const first = isBeside ? [`${marked(padded)}  ${palette.text(status)}`] : [marked(name)];
    const under = isBeside ? [] : below(status, palette.text);
    const whole = isSelected && name !== full ? below(full, palette.dim) : [];
    const noted = row.note === undefined ? [] : below(clean(row.note), palette.text);
    const detail = row.under === undefined ? [] : [palette.dim(`    ${cut(clean(row.under), columns - 4)}`)];
    return [...first, ...under, ...whole, ...noted, ...detail];
  }

  function listed(columns: number, apart: readonly string[]) {
    const rows = source.rows();
    const named = rows.map((row) => Bun.stringWidth(clean(row.name)));
    const widest = Math.min(LONGEST_NAME, Math.max(0, ...named));
    const { index } = cursor.selected();
    const warned = source.warnings().flatMap((warning) => toRows(`⚠ ${clean(warning)}`, columns));
    return rows.flatMap((row, at): Line[] => {
      const lines = rowLines(row, at === index, { columns, widest }).map((text) => ({ text, row: at }));
      const after = at === 0 ? warned.map(({ text }): Line => ({ text: palette.warning(text) })) : [];
      if (row.group === undefined || row.group === rows[at - 1]?.group) return [...lines, ...after];
      const blank = apart.map((text): Line => ({ text }));
      return [...blank, { text: palette.dim(cut(row.group, columns)), isHeading: true }, ...lines, ...after];
    });
  }

  return {
    takesEscape: true,
    opens(take) {
      repaint = () => take(undefined);
      return marks;
    },
    lines(columns) {
      const height = windowRows();
      const apart = gap(height);
      anchor();
      const { item, index } = cursor.selected();
      const help = item ? keyLines(hintOf(item), columns, keyRoom(height)) : [];
      const said = source.said();
      const message = said ? [...apart, ...toRows(clean(said), columns).map((row) => palette.text(row.text))] : [];
      const fixed = ROWS_AROUND + apart.length + around() + help.length - 1 + message.length;
      const every = listed(columns, apart);
      const shown = inView(every, index, Math.max(1, height - fixed));
      return [
        ...shown.map(({ text }) => text),
        ...(shown.length < every.length ? [palette.dim("  … more")] : []),
        ...message,
        ...apart,
        ...help.map((line) => keyed(line, palette)),
      ];
    },
    press(key) {
      marks.hold();
      if (key.name === "escape") return { answer: "closed" };
      if (key.name === "up" || key.name === "down") {
        marks.forget();
        cursor.move(key.name === "up" ? -1 : 1);
        shownId = cursor.selected().item?.id;
        changedAt = -Infinity;
        return undefined;
      }
      anchor();
      if (performance.now() - changedAt < SETTLE_MS) return void marks.forget();
      const { item } = cursor.selected();
      const letter = key.name === "backspace" || key.name === "delete" ? "x" : typed(key);
      const pressed = key.name === "enter" ? "enter" : LETTERS.find((one) => one === letter);
      if (!item || !pressed || !item.keys[pressed]) return void marks.forget();
      const act = () => source.press(item, pressed);
      if (!item.twice?.includes(pressed)) {
        marks.forget();
        act();
        return undefined;
      }
      armed = { id: item.id, key: pressed };
      marks.press(markOf(item.id, pressed), () => {
        act();
        repaint();
      });
      return undefined;
    },
  };
}
