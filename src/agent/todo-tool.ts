import { defineExtension, defineTool } from "@earendil-works/pi-durable";
import { arr, num, obj, oneOf, opt, str } from "@earendil-works/pi-schema";
import type { Change, Todo } from "~/todos/list.ts";
import { tally } from "~/todos/list.ts";
import type { TodoStore } from "~/todos/store.ts";

const DESCRIPTION =
  "The saved todo list of this folder, which you share with the user. It stays for later sessions. " +
  "Call it without arguments to read it, for example when the user speaks of todos or open work. " +
  "For work with three or more steps, add the steps and keep the list up to date while you work, " +
  "with one item in doing at a time. " +
  "Never remove or reword the items of the user without being asked. Mark them done when they are finished.";

const parameters = obj(
  {
    add: opt(arr(str(), { description: "Texts of new items" })),
    update: opt(
      arr(obj({ id: num(), state: opt(oneOf(["open", "doing", "done"])), text: opt(str()) }, { open: true }), {
        description: "New state or text of items",
      }),
    ),
    remove: opt(arr(num(), { description: "Ids of items to remove" })),
  },
  { open: true },
);

export function todoTools(todos: TodoStore) {
  const tool = defineTool({
    name: "todos",
    description: DESCRIPTION,
    parameters,
    replay: "safe",
    async execute({ add = [], update = [], remove = [] }, api, context) {
      const changes: Change[] = [
        ...add.map((text) => ({ kind: "add" as const, text })),
        ...update.map((item) => ({ kind: "set" as const, ...item })),
        ...remove.map((id) => ({ kind: "remove" as const, id })),
      ];
      const key = await api.memo("change", crypto.randomUUID(), context);
      const { items } = changes.length > 0 ? await todos.change(changes, { by: "agent", key }) : await todos.load();
      return {
        output: [{ type: "text", text: listed(items) }],
        details: { items: items.map(({ state, text }) => ({ state, text })) },
      };
    },
  });
  return defineExtension({ name: "todos", tools: [tool] });
}

export function todoLine({ id, state, by, text }: Todo) {
  return `${id} ${state} ${text}${by === "user" ? " (user)" : ""}`;
}

function listed(items: Todo[]) {
  return [`todos ${tally(items)}`, ...items.map(todoLine)].join("\n");
}
