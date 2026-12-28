import { deletableListPrompt, type Remove } from "~/console/prompts/deletable-list.ts";
import type { Keyboard } from "~/console/prompts/keyboard.ts";
import type { Option } from "~/console/prompts/list.ts";
import { type MemorySource, memoryPrompt } from "~/console/prompts/memory-prompt.ts";
import { type MessageQuestion, messagePrompt } from "~/console/prompts/message.ts";
import { sandboxPrompt, type SandboxSource } from "~/console/prompts/sandbox-list.ts";
import { settingsPrompt, type SettingsSource } from "~/console/prompts/settings-list.ts";
import { taskListPrompt, type TaskSource } from "~/console/prompts/task-list.ts";
import { type Prompt, runPrompt } from "~/console/prompts/prompt.ts";
import { inputPrompt, listPrompt, type TextQuestion } from "~/console/prompts/questions.ts";
import { type TodoSource, todoPrompt } from "~/console/prompts/todo-prompt.ts";
import { type UndoPages, undoPrompt } from "~/console/prompts/undo-prompt.ts";
import { clean } from "~/console/rendering/clean.ts";
import type { Palette } from "~/console/rendering/palette.ts";
import type { Screen } from "~/console/rendering/screen.ts";

const BACK = "\0back";

type Kept<T> = { about?: string; keeps?: T };
type Shown<T> = { about?: string; initialValue?: T };

export type QuestionsOptions = {
  screen: Screen;
  keyboard: Keyboard;
  palette: Palette;
  drawnOn: NodeJS.WriteStream;
  write: (escape: string) => void;
  rows: () => number;
  around: () => number;
  before: () => void;
  down: () => boolean;
  sent: (text: string) => void;
};

export function createQuestions({
  screen,
  keyboard,
  palette,
  drawnOn,
  write,
  rows,
  around,
  before,
  down,
  sent,
}: QuestionsOptions) {
  function ask<T>(prompt: Prompt<T>, signal?: AbortSignal) {
    before();
    return runPrompt(prompt, { screen, keyboard, drawnOn, write, signal });
  }

  function watched<T>(prompt: Prompt<T>, watch: (repaint: () => void) => void) {
    const closed = ask(prompt);
    watch(() => screen.paint());
    return closed;
  }

  let writing: MessageQuestion["draft"];

  return {
    typing() {
      const { before = "", after = "" } = writing?.input ?? {};
      return (before + after).trim() ? before + after : "";
    },
    async askMessage(signal?: AbortSignal, question?: MessageQuestion) {
      before();
      const follows = screen.isAfterMessage();
      writing = question?.draft;
      const prompt = messagePrompt(palette, rows, { ...question, down, follows, around });
      const text = await ask(prompt, signal);
      writing = undefined;
      if (text) {
        screen.hasSentMessage();
        sent(clean(text));
      }
      return text;
    },
    editTodos(source: TodoSource, watch: (repaint: () => void) => void) {
      return watched(todoPrompt(source, palette, rows, around), watch);
    },
    editMemory(source: MemorySource, watch: (repaint: () => void) => void) {
      return watched(memoryPrompt(source, palette, rows, around), watch);
    },
    editSettings<Name extends string>(source: SettingsSource<Name>, at: Name, watch: (repaint: () => void) => void) {
      return watched(settingsPrompt(source, at, palette, rows, around), watch);
    },
    editSandbox(source: SandboxSource, at: string | undefined, watch: (repaint: () => void) => void) {
      return watched(sandboxPrompt(source, at, palette, rows, around), watch);
    },
    listTasks(source: TaskSource, watch: (repaint: () => void) => void) {
      return watched(taskListPrompt(source, palette, rows, around), watch);
    },
    confirmUndo: (pages: UndoPages) => ask(undoPrompt(pages, palette, rows, around)),
    choose<T extends string>(title: string, options: Option<T>[], initialValue?: string, signal?: AbortSignal) {
      return ask(listPrompt({ title, options, initialValue, rows, around }, palette), signal);
    },
    chooseAbout<T extends string>(title: string, options: Option<T>[], { about, initialValue }: Shown<T> = {}) {
      return ask(listPrompt({ title, options, initialValue, rows, around, about }, palette));
    },
    chooseOrFirst<T extends string>(title: string, options: Option<T>[], { about, keeps }: Kept<T> = {}) {
      const words = keeps === undefined ? "esc takes the first" : "esc keeps it";
      const escape = { answer: keeps ?? options[0]!.value, words };
      return ask(listPrompt({ title, options, initialValue: keeps, rows, around, about, escape }, palette));
    },
    async chooseOrBack<T extends string>(title: string, options: Option<T>[], initialValue?: string) {
      const escape = { answer: BACK, words: "esc goes back" };
      const answer = await ask(listPrompt<string>({ title, options, initialValue, rows, around, escape }, palette));
      return answer === BACK ? undefined : (answer as T);
    },
    chooseOrDelete<T extends string>(
      title: string,
      options: Option<T>[],
      initialValue: string | undefined,
      remove: Remove<T>,
    ) {
      return ask(deletableListPrompt({ title, options, initialValue, rows, around, remove }, palette));
    },
    ask(label: string, { signal, ...question }: Omit<TextQuestion, "label"> & { signal?: AbortSignal }) {
      return ask(inputPrompt({ label, ...question }, palette), signal);
    },
  };
}
