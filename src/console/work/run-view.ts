import { createAnswerOutput } from "~/console/answer-output.ts";
import { createActivity } from "~/console/components/activity.ts";
import { createStreamedAnswer } from "~/console/components/streamed-answer.ts";
import { createToolGroup } from "~/console/components/tool-group.ts";
import { decoratedReport } from "~/console/decorated-report.ts";
import type { Palette } from "~/console/rendering/palette.ts";
import { reportedSurface } from "~/console/reported-surface.ts";
import { createPagedScreen } from "~/console/work/paged-screen.ts";

export type RunViewOptions = {
  palette: Palette;
  details: { shown: boolean };
  size: () => { columns: number; rows: number };
  repaint: () => void;
  kept?: number;
  height?: () => number;
  isStill?: () => boolean;
};

export function createRunView(options: RunViewOptions) {
  const { palette, details, size, repaint, kept, height = () => size().rows, isStill } = options;
  const paged = createPagedScreen({ size, repaint, kept });
  const { screen } = paged;
  const activity = createActivity({ repaint, palette, isStill });
  const tools = createToolGroup(palette, { details, height });
  const streamed = createStreamedAnswer({
    screen,
    activity,
    afterFrame: activity.later,
    palette,
    details,
    write: () => {},
    isStill,
  });
  const report = decoratedReport({ screen, activity, palette, tools, beforeTool: streamed.finish });
  const answers = createAnswerOutput({ screen, activity, streamed, details, decorated: true, rendered: true });

  function rest() {
    activity.hide();
    streamed.finish();
    screen.commit();
  }

  return {
    rows: () => paged.rows().map((row) => row.text),
    wrappedRows: paged.rows,
    activityLine: (columns: number) => activity.line(columns),
    close: rest,
    report,
    finish: streamed.finish,
    surface: {
      ...reportedSurface(report, streamed.finish),
      streamsAnswers: true,
      startRun: (startedAt: number) => activity.startRun(startedAt),
      idle() {
        activity.hide();
        repaint();
      },
      showAllText: streamed.showAllText,
      ...answers,
      rest,
    },
  };
}

export type RunView = ReturnType<typeof createRunView>;
