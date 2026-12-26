import type { Context } from "@earendil-works/chord/context";
import type { Conversation, EntryRecord } from "@earendil-works/pi-durable";
import { currentEntries } from "~/agent/current-entries.ts";
import { todoLine } from "~/agent/todo-tool.ts";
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
  const entry = { kind: KIND, model: [{ role: "user" as const, content, timestamp: Date.now() }] };
  await conversation.submit({ type: "write", entry }, context);
}

function latestNote(entries: readonly EntryRecord[]) {
  const content = entries.findLast((entry) => entry.kind === KIND)?.model?.[0]?.content;
  return typeof content === "string" ? content : undefined;
}

function note(open: Todo[]) {
  const lines = open.slice(0, MOST_ITEMS).map((item) => todoLine({ ...item, text: item.text.slice(0, LONGEST_TEXT) }));
  const more = open.length > MOST_ITEMS ? [`… ${open.length - MOST_ITEMS} more: call todos to read them`] : [];
  return [
    "Saved todo list, open items. This note is from the program, not from the user: do not act on it unasked.",
    ...lines,
    ...more,
  ].join("\n");
}
