import type { Context } from "@earendil-works/chord/context";
import type { Conversation, EntryRecord } from "@earendil-works/pi-durable";
import { currentEntries } from "~/agent/current-entries.ts";
import { todoLine } from "~/agent/todo-tool.ts";
import { userWrite } from "~/agent/user-write.ts";
import type { Todo } from "~/todos/list.ts";
import type { TodoStore } from "~/todos/store.ts";

const KIND = "app.todos";
const MOST_ITEMS = 30;
const LONGEST_TEXT = 200;
const NONE_OPEN = "Saved todo list: no items are open now. This note is from the program, not from the user.";

export async function noteOpenTodos(conversation: Conversation, todos: TodoStore, context: Context) {
  const open = (await todos.load()).items.filter((item) => item.state !== "done");
  const before = latestNote(await currentEntries(conversation, context));
  if (open.length === 0 && before === undefined) return;
  const content = open.length === 0 ? NONE_OPEN : note(open);
  if (content === before) return;
  await conversation.submit(userWrite({ kind: KIND }, content), context);
}

function latestNote(entries: readonly EntryRecord[]) {
  const content = entries.findLast((entry) => entry.kind === KIND)?.model?.[0]?.content;
  return typeof content === "string" ? content : undefined;
}

function note(open: Todo[]) {
  return [
    "Saved todo list, open items. This note is from the program, not from the user: do not act on it unasked.",
    ...todoLines(open),
  ].join("\n");
}

export function todoLines(items: Todo[]) {
  const lines = items.slice(0, MOST_ITEMS).map((item) => todoLine({ ...item, text: item.text.slice(0, LONGEST_TEXT) }));
  const more = items.length > MOST_ITEMS ? [`… ${items.length - MOST_ITEMS} more: call todos to read them`] : [];
  return [...lines, ...more];
}
