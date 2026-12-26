import { deletableListPrompt, type Remove } from "~/console/prompts/deletable-list.ts";
import type { Keyboard } from "~/console/prompts/keyboard.ts";
import type { Option } from "~/console/prompts/list.ts";
import { type MemorySource, memoryPrompt } from "~/console/prompts/memory-prompt.ts";
import { type MessageQuestion, messagePrompt } from "~/console/prompts/message.ts";
import { settingsPrompt, type SettingsSource } from "~/console/prompts/settings-list.ts";
import { taskListPrompt, type TaskSource } from "~/console/prompts/task-list.ts";
import { type Prompt, runPrompt } from "~/console/prompts/prompt.ts";
import { inputPrompt, listPrompt, type TextQuestion } from "~/console/prompts/questions.ts";
import { type TodoSource, todoPrompt } from "~/console/prompts/todo-prompt.ts";
import { type UndoPages, undoPrompt } from "~/console/prompts/undo-prompt.ts";
import type { Palette } from "~/console/rendering/palette.ts";
import type { Screen } from "~/console/rendering/screen.ts";

export type QuestionsOptions = {
  screen: Screen;
  keyboard: Keyboard;
  palette: Palette;
  drawnOn: NodeJS.WriteStream;
  write: (escape: string) => void;
  rows: () => number;
  before: () => void;
  down: () => boolean;
};

export function createQuestions({ screen, keyboard, palette, drawnOn, write, rows, before, down }: QuestionsOptions) {
  function ask<T>(prompt: Prompt<T>, signal?: AbortSignal) {
    before();
    return runPrompt(prompt, { screen, keyboard, drawnOn, write, signal });
  }

  return {
    askMessage(signal?: AbortSignal, question?: MessageQuestion) {
      return ask(messagePrompt(palette, rows, { ...question, down }), signal);
    },
    editTodos(source: TodoSource, watch: (repaint: () => void) => void) {
      const closed = ask(todoPrompt(source, palette, rows));
      watch(() => screen.paint());
      return closed;
    },
    editMemory(source: MemorySource, watch: (repaint: () => void) => void) {
      const closed = ask(memoryPrompt(source, palette, rows));
      watch(() => screen.paint());
      return closed;
    },
    editSettings<Name extends string>(source: SettingsSource<Name>, at: Name, watch: (repaint: () => void) => void) {
      const closed = ask(settingsPrompt(source, at, palette));
      watch(() => screen.paint());
      return closed;
    },
    listTasks(source: TaskSource, watch: (repaint: () => void) => void) {
      const closed = ask(taskListPrompt(source, palette, rows));
      watch(() => screen.paint());
      return closed;
    },
    confirmUndo: (pages: UndoPages) => ask(undoPrompt(pages, palette, rows)),
    choose<T extends string>(title: string, options: Option<T>[], initialValue?: string, signal?: AbortSignal) {
      return ask(listPrompt({ title, options, initialValue, rows }, palette), signal);
    },
    chooseOrDelete<T extends string>(
      title: string,
      options: Option<T>[],
      initialValue: string | undefined,
      remove: Remove<T>,
    ) {
      return ask(deletableListPrompt({ title, options, initialValue, rows, remove }, palette));
    },
    ask(label: string, { signal, ...question }: Omit<TextQuestion, "label"> & { signal?: AbortSignal }) {
      return ask(inputPrompt({ label, ...question }, palette), signal);
    },
  };
}
