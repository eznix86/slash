import { createTodoBlock } from "~/console/components/todo-list.ts";
import type { createToolGroup, ToolCall } from "~/console/components/tool-group.ts";
import type { Palette } from "~/console/rendering/palette.ts";
import type { Screen } from "~/console/rendering/screen.ts";
import type { ShownTodo } from "~/todos/list.ts";

export function createTodoRows(screen: Screen, tools: ReturnType<typeof createToolGroup>, palette: Palette) {
  const list = createTodoBlock(palette);
  let waiting: readonly ShownTodo[] | undefined;

  return {
    takes(call: ToolCall) {
      if (call.name !== "todos" || call.state === "failed") return false;
      if (call.state === "done") waiting = call.todos;
      return true;
    },
    showWhenSettled() {
      if (!waiting || !tools.isSettled()) return;
      list.set(waiting);
      waiting = undefined;
      screen.open(list.block);
      screen.paint();
    },
  };
}
