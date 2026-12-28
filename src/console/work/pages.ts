import { commandLines, outputRows } from "~/console/components/command-details.ts";
import { type TaskAnswer, taskListPrompt, type TaskSource } from "~/console/prompts/task-list.ts";
import type { Palette } from "~/console/rendering/palette.ts";
import { exactRows } from "~/console/rendering/rows.ts";
import { type LiveSource, livePage } from "~/console/work/live-page.ts";
import type { Move, PageControls, PageSize } from "~/console/work/page.ts";
import { promptPage } from "~/console/work/prompt-page.ts";
import { createRunView } from "~/console/work/run-view.ts";

export type Log = { command: string; output: () => string };

export type PagesOptions = { palette: Palette; size: () => PageSize; isStill?: () => boolean };

export function createPages({ palette, size, isStill }: PagesOptions) {
  return {
    list(source: TaskSource, answered: (answer: TaskAnswer) => Move | undefined) {
      return promptPage(
        taskListPrompt(source, palette, () => size().rows),
        answered,
      );
    },
    live: (source: LiveSource) => livePage(source, palette),
    run: ({ details, size: sized, repaint }: PageControls) =>
      createRunView({ palette, details, size: sized, repaint, isStill }),
    log({ command, output }: Log, { details }: PageControls) {
      return {
        body(columns: number) {
          const whole = { verb: "$", command, mark: "", branch: "", trunk: "" };
          const lines = details.shown ? commandLines(whole, palette).join("\n") : "";
          const asked = exactRows(lines, columns).map((row) => row.text);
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
