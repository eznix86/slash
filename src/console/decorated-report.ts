import type { createActivity } from "~/console/components/activity.ts";
import type { createToolGroup } from "~/console/components/tool-group.ts";
import { sentMessage } from "~/console/prompts/message.ts";
import type { Palette } from "~/console/rendering/palette.ts";
import type { Screen } from "~/console/rendering/screen.ts";
import type { Report } from "~/console/report.ts";
import { createTodoRows } from "~/console/todo-rows.ts";

export type DecoratedReportOptions = {
  screen: Screen;
  activity: ReturnType<typeof createActivity>;
  palette: Palette;
  tools: ReturnType<typeof createToolGroup>;
  beforeTool: () => void;
};

export function decoratedReport({ screen, activity, palette, tools, beforeTool }: DecoratedReportOptions): Report {
  const note = (text: string) => screen.print("note", text);
  const todos = createTodoRows(screen, tools, palette);
  return {
    intro: (text) => screen.print("intro", introLine(text, palette)),
    sent: (text) => screen.print("prompt", sentMessage(text, palette)),
    measurements: (text) => screen.print("measurements", palette.dim(text)),
    changes: (card) => screen.print("changes", card),
    aside: (text) => note(palette.dim(text)),
    print: note,
    note: (text) => note(palette.muted(text)),
    verbatim: (text) => screen.print("code", palette.muted(text)),
    warn: (text) => note(`⚠ ${text}`),
    fail: (text) => note(`✗ ${text}`),
    tool(call) {
      beforeTool();
      if (!todos.takes(call)) {
        const isFull = screen.overflows(tools.block) || tools.comesAfterYours(call);
        if (isFull && tools.isSettled()) screen.commit();
        tools.record(call);
        screen.open(tools.block);
        screen.paint();
      }
      todos.showWhenSettled();
    },
    toolOutput(id, output) {
      tools.stream(id, output);
      if (screen.shows(tools.block)) screen.paint();
    },
    toolProgress(id, progress) {
      tools.progress(id, progress);
      if (screen.shows(tools.block)) screen.paint();
    },
    toolSearch(id, route) {
      tools.search(id, route);
      if (screen.shows(tools.block)) screen.paint();
    },
    working: activity.show,
  };
}

function introLine(text: string, palette: Palette) {
  return text.startsWith("/ ") ? `${palette.accent("/")}${palette.dim(text.slice(1))}` : palette.dim(text);
}
