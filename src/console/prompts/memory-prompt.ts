import { type Editor, editableListPrompt } from "~/console/prompts/editable-list.ts";
import type { Prompt } from "~/console/prompts/prompt.ts";
import { clean } from "~/console/rendering/clean.ts";
import { cut } from "~/console/rendering/cut.ts";
import type { Palette } from "~/console/rendering/palette.ts";
import type { Change, Note } from "~/memory/notes.ts";
import { counted } from "~/support/counted.ts";

export type MemorySource = {
  title: string;
  notes: () => readonly Note[];
  problem: () => string | undefined;
  change: (change: Change) => void;
};

const EMPTY = "Nothing remembered yet. Tell the agent to remember something, or correct it.";
const LIST_HELP = "enter edit · x remove · esc close";

const shownText = (text: string) => clean(text).replace(/\s+/g, " ");

export function memoryPrompt(
  source: MemorySource,
  palette: Palette,
  rows: () => number,
  around?: () => number,
): Prompt<"closed"> {
  const idOf = (note: Note) => {
    const notes = source.notes();
    const earlier = notes.slice(0, notes.indexOf(note)).filter((other) => other.text === note.text).length;
    return `${earlier}:${note.text}`;
  };

  function edit({ text: old }: Note, editor: Editor) {
    editor.keep();
    editor.edit("Edit note", shownText(old), (text) => {
      if (text !== shownText(old)) source.change({ kind: "change", old, text });
    });
  }

  return editableListPrompt<Note>(
    {
      title: source.title,
      tally() {
        const count = source.notes().length;
        return count === 0 ? "empty" : counted(count, "note");
      },
      empty: EMPTY,
      help: LIST_HELP,
      items: source.notes,
      idOf,
      line(note, { isSelected, hint, columns }) {
        const shown = cut(shownText(note.text), columns - 2 - hint.length);
        const paint = isSelected ? palette.strong : palette.muted;
        return `${isSelected ? palette.strong("› ") : "  "}${paint(shown)}${palette.dim(hint)}`;
      },
      whole: (note) => shownText(note.text),
      problem: () => source.problem(),
      remove: (note) => source.change({ kind: "remove", old: note.text }),
      enter: (note, editor) => note && edit(note, editor),
    },
    palette,
    rows,
    around,
  );
}
