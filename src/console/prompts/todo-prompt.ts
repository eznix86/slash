import { itemText, todoMark } from "~/console/components/todo-list.ts";
import { type Editor, editableListPrompt } from "~/console/prompts/editable-list.ts";
import type { Prompt } from "~/console/prompts/prompt.ts";
import { cut } from "~/console/rendering/cut.ts";
import type { Palette } from "~/console/rendering/palette.ts";
import { type Change, tally, type Todo } from "~/todos/list.ts";

export type TodoSource = {
  title: string;
  items: () => readonly Todo[];
  problem: () => string | undefined;
  change: (change: Change) => void;
};

const EMPTY = "No todos yet. Press a to add the first one.";
const LIST_HELP = "space check · a add · e edit · x remove · c clear done · esc close";
const CLEAR_AGAIN = "press c again to clear the done items";

export function todoPrompt(
  source: TodoSource,
  palette: Palette,
  rows: () => number,
  around?: () => number,
): Prompt<"closed"> {
  function add(editor: Editor) {
    editor.edit("New todo", "", (text) => {
      editor.toEnd();
      source.change({ kind: "add", text });
    });
  }

  function command(letter: string, item: Todo | undefined, editor: Editor) {
    if (letter === "a") return add(editor);
    if (!item) return;
    editor.keep();
    if (letter === " ") source.change({ kind: "toggle", id: item.id });
    if (letter === "e") {
      editor.edit("Edit todo", itemText(item.text), (text) => source.change({ kind: "set", id: item.id, text }));
    }
  }

  return editableListPrompt<Todo>(
    {
      title: source.title,
      tally: () => tally(source.items()),
      empty: EMPTY,
      help: LIST_HELP,
      items: source.items,
      idOf: (item) => item.id,
      line({ state, text }, { isSelected, hint, columns }) {
        const shown = cut(itemText(text), columns - 4 - hint.length);
        const paint = isSelected ? palette.strong : state === "done" ? palette.dim : palette.muted;
        return `${isSelected ? palette.strong("› ") : "  "}${todoMark(state, palette)} ${paint(shown)}${palette.dim(hint)}`;
      },
      whole: (item) => itemText(item.text),
      problem: () => source.problem(),
      remove: (item) => source.change({ kind: "remove", id: item.id }),
      enter: (item, editor) => (item ? command(" ", item, editor) : add(editor)),
      letter: command,
      clearing: {
        letter: "c",
        warning: CLEAR_AGAIN,
        isOffered: () => source.items().some((item) => item.state === "done"),
        clear: () => source.change({ kind: "clearDone" }),
      },
    },
    palette,
    rows,
    around,
  );
}
