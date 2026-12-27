export type TodoState = "open" | "doing" | "done";

export type Todo = {
  id: number;
  text: string;
  state: TodoState;
  by: "user" | "agent";
  added: number;
  changed: number;
};

export type ShownTodo = Pick<Todo, "state" | "text">;

export type TodoList = { nextId: number; items: Todo[] };

export type Change =
  | { kind: "add"; text: string }
  | { kind: "set"; id: number; state?: TodoState; text?: string }
  | { kind: "toggle"; id: number }
  | { kind: "remove"; id: number }
  | { kind: "clearDone" };

export type Edit = { by: Todo["by"]; at: number };

export class NoTodo extends Error {}

export const emptyList: TodoList = { nextId: 1, items: [] };

export function applied(list: TodoList, changes: readonly Change[], edit: Edit): TodoList {
  return changes.reduce((next, change) => appliedOne(next, change, edit), list);
}

export function tally(items: readonly ShownTodo[]) {
  if (items.length === 0) return "empty";
  return `${items.filter((item) => item.state === "done").length} of ${items.length} done`;
}

function appliedOne({ nextId, items }: TodoList, change: Change, { by, at }: Edit): TodoList {
  switch (change.kind) {
    case "add": {
      const added = { id: nextId, text: oneLineOf(change.text), state: "open" as const, by, added: at, changed: at };
      return { nextId: nextId + 1, items: [...items, added] };
    }
    case "set": {
      const { state, text } = change;
      return {
        nextId,
        items: replaced(items, change.id, (item) => ({
          ...item,
          state: state ?? item.state,
          text: text === undefined ? item.text : oneLineOf(text),
          changed: at,
        })),
      };
    }
    case "toggle":
      return {
        nextId,
        items: replaced(items, change.id, (item) => ({
          ...item,
          state: item.state === "done" ? "open" : "done",
          changed: at,
        })),
      };
    case "remove":
      found(items, change.id);
      return { nextId, items: items.filter((item) => item.id !== change.id) };
    case "clearDone":
      return { nextId, items: items.filter((item) => item.state !== "done") };
  }
}

function replaced(items: Todo[], id: number, replace: (item: Todo) => Todo) {
  const wanted = found(items, id);
  return items.map((item) => (item === wanted ? replace(item) : item));
}

function found(items: Todo[], id: number) {
  const item = items.find((candidate) => candidate.id === id);
  if (!item) throw new NoTodo(`There is no todo ${id}`);
  return item;
}

function oneLineOf(text: string) {
  const line = text.replace(/\s*[\r\n]+\s*/g, " ").trim();
  if (!line) throw new Error("A todo needs text");
  return line;
}
