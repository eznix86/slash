import { editInput, type Input, renderInput } from "~/console/prompts/input.ts";
import { createCursor, emptyRow, isRemovalKey, itemRows } from "~/console/prompts/item-list.ts";
import { type Key, typed } from "~/console/prompts/keys.ts";
import { createPressAgain } from "~/console/prompts/press-again.ts";
import type { Prompt } from "~/console/prompts/prompt.ts";
import { clean } from "~/console/rendering/clean.ts";
import { cut } from "~/console/rendering/cut.ts";
import type { Palette } from "~/console/rendering/palette.ts";
import { keyed } from "~/console/rendering/key-names.ts";
import { keyLines, keyRoom } from "~/console/rendering/key-rows.ts";
import { gap, nothingAround } from "~/console/rendering/spacing.ts";

export type Editor = {
  keep: () => void;
  toEnd: () => void;
  edit: (label: string, text: string, save: (text: string) => void) => void;
};

type ItemView = { isSelected: boolean; hint: string; columns: number };

export type EditableList<Item> = {
  title: string;
  tally: () => string;
  empty: string;
  help: string;
  items: () => readonly Item[];
  idOf: (item: Item) => string | number;
  line: (item: Item, view: ItemView) => string;
  whole: (item: Item) => string;
  problem: () => string | undefined;
  remove: (item: Item) => void;
  enter: (item: Item | undefined, editor: Editor) => void;
  letter?: (letter: string, item: Item | undefined, editor: Editor) => void;
  clearing?: { letter: string; warning: string; isOffered: () => boolean; clear: () => void };
};

type Mode = { kind: "list" } | { kind: "typing"; label: string; input: Input; save: (text: string) => void };

type Typing = Extract<Mode, { kind: "typing" }>;

const INPUT_HELP = "enter save · esc back";
const REMOVE_AGAIN = "press x again to remove";
const CLEAR_TARGET = "clear";

export function editableListPrompt<Item>(
  list: EditableList<Item>,
  palette: Palette,
  rows: () => number,
  around: () => number = nothingAround,
): Prompt<"closed"> {
  let mode: Mode = { kind: "list" };
  const cursor = createCursor(list.items, list.idOf);
  const marks = createPressAgain();
  let repaint = () => {};
  const targetOf = (item: Item) => `item ${list.idOf(item)}`;
  const editor: Editor = {
    keep: cursor.keep,
    toEnd: cursor.toEnd,
    edit(label, text, save) {
      mode = { kind: "typing", label, input: { before: text, after: "" }, save };
    },
  };

  function pressTwice(target: string, action: () => void) {
    marks.press(target, () => {
      action();
      repaint();
    });
  }

  function pressInList(key: Key) {
    const { item } = cursor.selected();
    if (isRemovalKey(key)) {
      if (!item) return;
      cursor.keep();
      pressTwice(targetOf(item), () => list.remove(item));
      return;
    }
    const { clearing } = list;
    if (clearing && typed(key) === clearing.letter) {
      if (clearing.isOffered()) pressTwice(CLEAR_TARGET, clearing.clear);
      return;
    }
    marks.forget();
    if (key.name === "up" || key.name === "down") cursor.move(key.name === "up" ? -1 : 1);
    if (key.name === "enter") list.enter(item, editor);
    for (const letter of typed(key) ?? "") {
      if (mode.kind === "list") list.letter?.(letter, cursor.selected().item, editor);
      else pressInInput({ name: "text", text: letter }, mode);
    }
  }

  function pressInInput(key: Key, typing: Typing) {
    if (key.name === "enter") {
      const text = (typing.input.before + typing.input.after).trim();
      if (text) typing.save(text);
    }
    if (key.name === "enter" || key.name === "escape") mode = { kind: "list" };
    else mode = { ...typing, input: editInput(typing.input, key) };
  }

  function itemLine(item: Item, isSelected: boolean, columns: number) {
    const hint = marks.marked() === targetOf(item) ? `  ${REMOVE_AGAIN}` : "";
    return list.line(item, { isSelected, hint, columns });
  }

  function itemLines(columns: number, taken: number) {
    const { items, index } = cursor.selected();
    if (items.length === 0) return [emptyRow(list.empty, columns, palette)];
    const line = (item: Item, isSelected: boolean) => itemLine(item, isSelected, columns);
    return itemRows({ items, index, columns, rows: rows(), palette, line, whole: list.whole, taken });
  }

  return {
    takesEscape: true,
    opens(take) {
      repaint = () => take(undefined);
      return marks;
    },
    lines(columns) {
      const problem = list.problem();
      const typed =
        mode.kind === "list" ? [] : renderInput({ label: mode.label, input: mode.input, isSecret: false }, palette);
      const warning = marks.marked() === CLEAR_TARGET ? list.clearing?.warning : undefined;
      const apart = gap(rows());
      const help = keyLines(mode.kind === "list" ? list.help : INPUT_HELP, columns, keyRoom(rows()));
      return [
        `${palette.text(list.title)}${palette.dim(` · ${list.tally()}`)}`,
        ...apart,
        ...itemLines(columns, apart.length * 2 + around() + typed.length + help.length - 1),
        ...typed,
        ...(problem ? [palette.text(cut(clean(problem).split("\n")[0]!, columns))] : []),
        ...(warning ? [palette.dim(cut(warning, columns))] : []),
        ...apart,
        ...help.map((line) => keyed(line, palette)),
      ];
    },
    press(key) {
      marks.hold();
      if (mode.kind === "typing") pressInInput(key, mode);
      else if (key.name === "escape") return { answer: "closed" };
      else pressInList(key);
      return undefined;
    },
  };
}
