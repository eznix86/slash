import { editInput, emptyInput } from "~/console/prompts/input.ts";
import { isRemovalKey } from "~/console/prompts/item-list.ts";
import type { Key } from "~/console/prompts/keys.ts";
import { createList, editList, type List, matching, type Option, renderList } from "~/console/prompts/list.ts";
import { createPressAgain } from "~/console/prompts/press-again.ts";
import type { Prompt } from "~/console/prompts/prompt.ts";
import { cleanOption, type ListQuestion } from "~/console/prompts/questions.ts";
import { clean } from "~/console/rendering/clean.ts";
import type { Palette } from "~/console/rendering/palette.ts";

type Removal<T extends string> = { options: Option<T>[]; note: string };

export type Remove<T extends string> = (value: T) => Removal<T> & { settled?: Promise<Removal<T>> };

export type DeletableAnswer<T extends string> = { kind: "chosen"; value: T } | { kind: "emptied"; note: string };

const CONFIRM = "press x again to delete";

export function deletableListPrompt<T extends string>(
  { title, options, initialValue, rows, remove }: ListQuestion<T> & { remove: Remove<T> },
  palette: Palette,
): Prompt<DeletableAnswer<T>> {
  const heading = clean(title);
  let shown = options.map(cleanOption);
  let list: List = createList(shown, initialValue);
  const marks = createPressAgain();
  let isMarkedByX = false;
  let note: string | undefined;
  let take: (result: { answer: DeletableAnswer<T> } | undefined) => void = () => {};

  const selected = () => matching(shown, list)[list.selected];
  const marked = () =>
    shown.map((option) =>
      option.value === marks.marked() ? { ...option, hint: option.cannotDelete ?? CONFIRM } : option,
    );

  function confirm(value: T) {
    const removal = remove(value);
    show(removal);
    void removal.settled?.then(show);
  }

  function show(removal: Removal<T>) {
    shown = removal.options.map(cleanOption);
    note = clean(removal.note);
    const last = matching(shown, list).length - 1;
    list = { ...list, selected: Math.max(0, Math.min(list.selected, last)) };
    take(shown.length === 0 ? { answer: { kind: "emptied", note } } : undefined);
  }

  function pressDelete(isX: boolean) {
    const option = selected();
    if (!option) return;
    if (marks.marked() !== option.value) isMarkedByX = isX;
    marks.press(option.value, option.cannotDelete ? undefined : () => confirm(option.value));
  }

  function edit(key: Key) {
    const typed = key.name === "text" && !key.isPasted ? key.text : undefined;
    if (marks.marked() !== undefined && isMarkedByX && typed !== undefined) {
      list = { filter: editInput(emptyInput, { name: "text", text: `x${typed}` }), selected: 0 };
    } else list = editList(shown, list, key);
    marks.forget();
  }

  return {
    lines: (columns) => renderList(heading, marked(), list, columns, palette, rows(), { note, keys: "x delete" }),
    opens(taken) {
      take = taken;
      return marks;
    },
    press(key) {
      marks.hold();
      note = undefined;
      if (isRemovalKey(key) && list.filter.before + list.filter.after === "") {
        pressDelete(key.name === "text");
        return undefined;
      }
      edit(key);
      const chosen = selected();
      return key.name === "enter" && chosen ? { answer: { kind: "chosen", value: chosen.value } } : undefined;
    },
  };
}
