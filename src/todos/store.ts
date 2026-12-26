import { join } from "node:path";
import { readStoredJson } from "~/config/stored-json.ts";
import { replaceFile } from "~/support/files.ts";
import { isRecord } from "~/support/guards.ts";
import { waitForLock } from "~/support/lock.ts";
import { applied, type Change, emptyList, type Todo, type TodoList } from "~/todos/list.ts";

const KEPT_KEYS = 200;

type Stored = TodoList & { keys: string[] };

export type TodoStore = ReturnType<typeof openTodoList>;

export function openTodoList(directory: string) {
  const path = join(directory, "todos.json");
  const lockPath = join(directory, "todos.lock");
  const read = async (): Promise<Stored> =>
    (await readStoredJson(path, { isValid: isStored, remedy: "Fix or delete it to use the todo list." })) ?? {
      ...emptyList,
      keys: [],
    };

  async function change(changes: readonly Change[], { by, key }: { by: Todo["by"]; key?: string }): Promise<TodoList> {
    using _lock = await waitForLock(lockPath);
    const { keys, ...list } = await read();
    if (key !== undefined && keys.includes(key)) return list;
    const next = applied(list, changes, { by, at: Date.now() });
    const stored: Stored = { ...next, keys: key === undefined ? keys : [...keys, key].slice(-KEPT_KEYS) };
    await replaceFile(path, JSON.stringify(stored, null, 2));
    return next;
  }

  return {
    async load(): Promise<TodoList> {
      const { nextId, items } = await read();
      return { nextId, items };
    },
    change,
  };
}

function isStored(value: unknown): value is Stored {
  return (
    isRecord(value) &&
    Number.isSafeInteger(value.nextId) &&
    Array.isArray(value.items) &&
    value.items.every((item) => isTodo(item) && item.id < (value.nextId as number)) &&
    new Set(value.items.map((item: Todo) => item.id)).size === value.items.length &&
    Array.isArray(value.keys) &&
    value.keys.every((key) => typeof key === "string")
  );
}

function isTodo(value: unknown): value is Todo {
  return (
    isRecord(value) &&
    Number.isSafeInteger(value.id) &&
    typeof value.text === "string" &&
    ["open", "doing", "done"].includes(value.state as string) &&
    ["user", "agent"].includes(value.by as string) &&
    typeof value.added === "number" &&
    typeof value.changed === "number"
  );
}
