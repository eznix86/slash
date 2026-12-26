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
};

export function createRunView({ palette, details, size, repaint, kept }: RunViewOptions) {
  const columns = () => size().columns;
  const paged = createPagedScreen({ columns, repaint, kept });
  const { screen } = paged;
  const activity = createActivity({ repaint, palette });
  const tools = createToolGroup(palette, { details, height: () => size().rows });
  const streamed = createStreamedAnswer({
    screen,
    activity,
    afterFrame: activity.later,
    onThought: () => {},
    onFinished: () => {},
    palette,
    details,
    write: () => {},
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
    surface: {
      ...reportedSurface(report, streamed.finish),
      streamsAnswers: true,
      startRun: (startedAt: number) => activity.startRun(startedAt),
      idle() {
        activity.hide();
        repaint();
      },
      showAllText: streamed.showAllText,
      thinking: answers.thinking,
      answer: answers.answer,
      endThought: answers.endThought,
      textHasFlowedOut: answers.textHasFlowedOut,
      endMessage: answers.endMessage,
      rest,
    },
  };
}

export type RunView = ReturnType<typeof createRunView>;
