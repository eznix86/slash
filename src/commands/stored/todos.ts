import type { App } from "~/app.ts";
import { liveStored } from "~/commands/stored/live-stored.ts";
import { COMMAND_NAME } from "~/config/name.ts";
import { clean } from "~/console/rendering/clean.ts";
import { describePlace, type Place, type PlaceKind } from "~/sessions/place.ts";
import { type Change, NoTodo, type TodoList } from "~/todos/list.ts";
import { openTodoList } from "~/todos/store.ts";

export async function todosCommand(app: App, { place: kind, change }: { place: PlaceKind; change?: Change }) {
  const place = await describePlace(kind, process.cwd(), app.home);
  if (change) return changeFromScript(app, place, change);
  if (app.terminal.opensScreens) return showTodos(app, place);
  const { items } = await openTodoList(place.sessions).load();
  if (items.length === 0) process.stdout.write("No todos yet\n");
  for (const { id, state, text } of items) {
    process.stdout.write(`${id}\t${state}\t${clean(text).replace(/\s+/g, " ")}\n`);
  }
  const todos = `${COMMAND_NAME}${kind === "global" ? " g" : ""} todos`;
  app.terminal.insteadOfList(`Change it with ${todos} add <text>, done <id> or remove <id>`);
}

async function changeFromScript(app: App, place: Place, change: Change) {
  const { nextId } = await openTodoList(place.sessions)
    .change([change], { by: "user" })
    .catch((error: unknown) => {
      if (!(error instanceof NoTodo)) throw error;
      const list = place.kind === "global" ? `${COMMAND_NAME} g todos` : `${COMMAND_NAME} todos`;
      throw new Error(`${error.message}. See ${list}.`);
    });
  app.terminal.note(changedNote(change, nextId));
}

function changedNote(change: Change, nextId: number) {
  switch (change.kind) {
    case "add":
      return `Added todo ${nextId - 1}`;
    case "remove":
      return `Removed todo ${change.id}`;
    case "set":
    case "toggle":
      return `Todo ${change.id} is done`;
    case "clearDone":
      return "Removed the done todos";
  }
}

export async function showTodos(app: App, place: Place) {
  const todos = openTodoList(place.sessions);
  const store = { load: () => todos.load(), change: (change: Change) => todos.change([change], { by: "user" }) };
  await liveStored<TodoList, Change>(store, ({ state, problem, change }, watch) =>
    app.terminal.editTodos(
      { title: place.kind === "global" ? "Global todos" : "Todos", items: () => state().items, problem, change },
      watch,
    ),
  );
}
