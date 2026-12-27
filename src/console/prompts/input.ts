import type { Palette } from "~/console/rendering/palette.ts";
import type { Key } from "~/console/prompts/keys.ts";

export type Input = { before: string; after: string };

export type InputView = { label: string; input: Input; isSecret: boolean; placeholder?: string; problem?: string };

const graphemes = new Intl.Segmenter();
const split = (text: string) => Array.from(graphemes.segment(text), ({ segment }) => segment);

export const emptyInput: Input = { before: "", after: "" };

export function editInput({ before, after }: Input, key: Key): Input {
  switch (key.name) {
    case "text":
      return { before: before + key.text.replace(/[\n\t]/g, ""), after };
    case "backspace":
      return { before: split(before).slice(0, -1).join(""), after };
    case "delete":
      return { before, after: split(after).slice(1).join("") };
    case "clear":
      return { before: "", after };
    case "deleteWord":
      return { before: before.replace(/(\S+)?\s*$/u, ""), after };
    case "left":
      return { before: split(before).slice(0, -1).join(""), after: (split(before).at(-1) ?? "") + after };
    case "right":
      return { before: before + (split(after)[0] ?? ""), after: split(after).slice(1).join("") };
    case "wordLeft": {
      const kept = before.replace(/\S*\s*$/u, "");
      return { before: kept, after: before.slice(kept.length) + after };
    }
    case "wordRight": {
      const word = /^\s*\S*/u.exec(after)![0];
      return { before: before + word, after: after.slice(word.length) };
    }
    case "home":
      return { before: "", after: before + after };
    case "end":
      return { before: before + after, after: "" };
    case "enter":
    case "sendNow":
    case "tab":
    case "endOfInput":
    case "toggleDetails":
    case "cycleThinking":
    case "background":
    case "suspend":
    case "quit":
    case "escape":
    case "cancel":
    case "pageUp":
    case "pageDown":
    case "up":
    case "down":
      return { before, after };
  }
}

export function renderInput({ label, input, isSecret, placeholder, problem }: InputView, palette: Palette) {
  const mask = (text: string) => (isSecret ? "•".repeat(split(text).length) : text);
  const [under = " ", ...rest] = split(mask(input.after));
  const hint = !input.before && !input.after && placeholder ? palette.dim(placeholder) : "";
  const lines = [palette.text(label), `› ${mask(input.before)}\x1b[7m${under}\x1b[27m${rest.join("")}${hint}`];
  return problem ? [...lines, palette.dim(problem)] : lines;
}
