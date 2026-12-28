import { editInput, emptyInput, renderInput } from "~/console/prompts/input.ts";
import { createList, editList, matching, type Option, renderList } from "~/console/prompts/list.ts";
import type { Prompt } from "~/console/prompts/prompt.ts";
import { clean } from "~/console/rendering/clean.ts";
import { nothingAround } from "~/console/rendering/spacing.ts";
import type { Palette } from "~/console/rendering/palette.ts";

export type ListQuestion<T extends string> = {
  title: string;
  options: Option<T>[];
  initialValue?: string;
  rows: () => number;
  around?: () => number;
  about?: string;
  escape?: { answer: T; words: string };
};

export function listPrompt<T extends string>(
  { title, options, initialValue, rows, around = nothingAround, about, escape }: ListQuestion<T>,
  palette: Palette,
): Prompt<T> {
  const heading = clean(title);
  const shown = options.map(cleanOption);
  let list = createList(shown, initialValue);
  const footer = { about: about && clean(about), ...(escape ? { escape: escape.words } : {}) };
  return {
    takesEscape: escape !== undefined,
    lines: (columns) => renderList(heading, shown, list, columns, palette, rows(), { ...footer, around: around() }),
    press(key) {
      if (key.name === "escape") return escape && { answer: escape.answer };
      list = editList(shown, list, key);
      const chosen = matching(shown, list)[list.selected];
      return key.name === "enter" && chosen ? { answer: chosen.value } : undefined;
    },
  };
}

export type TextQuestion = { label: string; isSecret?: boolean; placeholder?: string };

export function inputPrompt({ label, isSecret = false, placeholder }: TextQuestion, palette: Palette): Prompt<string> {
  const question = clean(label);
  const example = placeholder === undefined ? undefined : clean(placeholder);
  let input = emptyInput;
  let problem: string | undefined;
  return {
    lines: () => renderInput({ label: question, input, isSecret, placeholder: example, problem }, palette),
    press(key) {
      input = editInput(input, key);
      const value = (input.before + input.after).trim();
      problem = key.name === "enter" && isSecret && !value ? "Required" : undefined;
      return key.name === "enter" && !problem ? { answer: value } : undefined;
    },
  };
}

export function cleanOption<T extends string>({
  value,
  label,
  hint,
  tag,
  keepsHint,
  cannotDelete,
  asks,
}: Option<T>): Option<T> {
  return {
    value,
    keepsHint,
    cannotDelete,
    asks: asks === undefined ? undefined : clean(asks),
    label: clean(label),
    hint: hint === undefined ? undefined : clean(hint),
    tag: tag === undefined ? undefined : clean(tag),
  };
}
