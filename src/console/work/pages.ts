import { commandRows, outputRows } from "~/console/components/command-details.ts";
import { type TaskAnswer, taskListPrompt, type TaskSource } from "~/console/prompts/task-list.ts";
import type { Palette } from "~/console/rendering/palette.ts";
import { type LiveSource, livePage } from "~/console/work/live-page.ts";
import type { Move, PageControls, PageSize } from "~/console/work/page.ts";
import { promptPage } from "~/console/work/prompt-page.ts";
import { createRunView } from "~/console/work/run-view.ts";

export type Log = { command: string; output: () => string };

export function createPages({ palette, size }: { palette: Palette; size: () => PageSize }) {
  return {
    list(source: TaskSource, answered: (answer: TaskAnswer) => Move | undefined) {
      return promptPage(
        taskListPrompt(source, palette, () => size().rows),
        answered,
      );
    },
    live: (source: LiveSource) => livePage(source, palette),
    run: ({ details, size: sized, repaint }: PageControls) => createRunView({ palette, details, size: sized, repaint }),
    log({ command, output }: Log, { details }: PageControls) {
      return {
        body(columns: number) {
          const whole = { verb: "$", command, mark: "", branch: "", trunk: "" };
          const asked = details.shown ? commandRows(whole, columns, palette) : [];
          return [
            ...asked,
            ...outputRows({ output: { text: output(), droppedLines: 0, isWhole: true }, trunk: "" }, columns, palette),
          ];
        },
        close() {},
      };
    },
  };
}
