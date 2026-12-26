import type { createNotice } from "~/console/components/notice.ts";
import type { createStreamedAnswer } from "~/console/components/streamed-answer.ts";
import { type createToolGroup, hasDetail, renderToolGroup, type ToolCall } from "~/console/components/tool-group.ts";
import type { Palette } from "~/console/rendering/palette.ts";
import type { Screen } from "~/console/rendering/screen.ts";
import { messageOf } from "~/support/message-of.ts";

export function createRecall() {
  let thought = "";
  let calls: ToolCall[] = [];

  function peek(columns: number) {
    const detailed = calls.some((call) => hasDetail(call, columns));
    if (!thought && !detailed) return undefined;
    return { thought, calls: detailed ? calls : [] };
  }

  function reset() {
    thought = "";
    calls = [];
  }

  return {
    keepThought(text: string) {
      thought = text;
    },
    keepCalls(latest: ToolCall[]) {
      calls = latest;
    },
    reset,
    peek,
    take(columns: number) {
      const found = peek(columns);
      if (found) reset();
      return found;
    },
  };
}

export type DetailsOptions = {
  state: { shown: boolean };
  screen: Screen;
  streamed: ReturnType<typeof createStreamedAnswer>;
  tools: ReturnType<typeof createToolGroup>;
  recall: ReturnType<typeof createRecall>;
  notice: ReturnType<typeof createNotice>;
  palette: Palette;
  columns: () => number;
  warn: (message: string) => void;
};

export function createDetailsSwitch(options: DetailsOptions) {
  const { state, screen, streamed, tools, recall, notice, palette, columns, warn } = options;
  let save: ((shown: boolean) => Promise<void>) | undefined;
  let held: string | undefined;

  const printBelow = (text: string) => screen.print("tools", text, { moves: true });

  function printRecalled() {
    const isLive = screen.shows(tools.block) && tools.block.rows(columns()).length > 0;
    if (isLive || streamed.hasThoughtInReach()) return;
    const passed = streamed.takePassedThought();
    if (passed) recall.keepThought(passed);
    const recalled = recall.take(columns());
    if (!recalled) return;
    const width = columns();
    const thought = recalled.thought
      ? Bun.wrapAnsi(recalled.thought, width, { hard: true, trim: false }).split("\n").map(palette.dim)
      : [];
    const commands = renderToolGroup(recalled.calls, width, palette, { isShown: true });
    const parts = [thought, commands].filter((rows) => rows.length > 0);
    const text = parts.map((rows) => rows.join("\n")).join("\n\n");
    if (streamed.isTooTall()) held = held ? `${held}\n\n${text}` : text;
    else printBelow(text);
  }

  function show(shown: boolean) {
    if (!save) return;
    screen.reshape(() => {
      state.shown = shown;
    });
    streamed.showThought();
    notice.show(shown ? "Details shown" : "Details hidden");
    save(shown).catch((error) => warn(messageOf(error)));
  }

  return {
    keep(shown: boolean) {
      if (shown !== state.shown) show(shown);
    },
    printHeld() {
      if (held === undefined) return;
      const text = held;
      held = undefined;
      printBelow(text);
    },
    use(shown: boolean, store: (shown: boolean) => Promise<void>) {
      state.shown = shown;
      save = store;
    },
    hint() {
      if (!save || state.shown) return undefined;
      const hidden = streamed.hasThought() || tools.hasHiddenDetail(columns()) || recall.peek(columns());
      return hidden ? "ctrl+o" : undefined;
    },
    toggle() {
      show(!state.shown);
      if (save && state.shown) printRecalled();
    },
  };
}
