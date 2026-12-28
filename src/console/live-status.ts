import { createActivity } from "~/console/components/activity.ts";
import { createHint } from "~/console/components/hint.ts";
import { createNotice } from "~/console/components/notice.ts";
import { cut } from "~/console/rendering/cut.ts";
import { blockRows, type Row } from "~/console/rendering/rows.ts";
import type { Palette } from "~/console/rendering/palette.ts";
import type { Steering } from "~/console/steering.ts";
import type { QuestionPanel } from "~/console/question-panel.ts";
import { keyed } from "~/console/rendering/key-names.ts";
import { gap } from "~/console/rendering/spacing.ts";

export type LiveStatusOptions = {
  palette: Palette;
  steering: Steering;
  questionPanel: QuestionPanel;
  repaint: () => void;
  rows: () => number;
  detailsHint: () => string | undefined;
  thinkingAside: () => string | undefined;
  stopHint: () => string | undefined;
  bar: (columns: number) => string | undefined;
  isStill?: () => boolean;
};

export function createLiveStatus(options: LiveStatusOptions) {
  const { palette, steering, questionPanel, repaint, rows, detailsHint, thinkingAside, stopHint, bar, isStill } =
    options;
  const activity = createActivity({ repaint, palette, isStill });
  const notice = createNotice(repaint);
  const hint = createHint(repaint);

  function activityLine(columns: number) {
    const note = notice.current();
    const stops = activity.isStoppable() ? stopHint() : undefined;
    const standing = [stops, thinkingAside(), detailsHint(), steering.hint()];
    const asides = note ? [note] : standing.filter((aside) => aside !== undefined);
    return activity.line(columns, asides) ?? (note && palette.dim(cut(note, columns)));
  }

  const steeredRows = (columns: number, height: number): Row[] =>
    steering.isShown() ? blockRows(steering.rows(columns, height), columns) : [];

  function askedRows(columns: number, height: number) {
    const isBeside = !questionPanel.isArmed() && steering.isDrafting();
    const draft = isBeside ? blockRows(steering.rows(columns, Math.min(3, height - 1)), columns) : [];
    return [...questionPanel.rows(columns, height - draft.length), ...draft];
  }

  const aboveQuestion = () => (questionPanel.isShown() ? gap(rows()) : []);

  function inputRows(columns: number) {
    const most = Math.max(1, rows() - 3 - aboveQuestion().length - (bar(columns) === undefined ? 0 : 1));
    return questionPanel.isShown() ? askedRows(columns, most) : steeredRows(columns, most);
  }

  return {
    activity,
    notice,
    hint,
    inputHeight: (columns: number) => inputRows(columns).length + aboveQuestion().length,
    lines(columns: number, { isQuiet }: { isQuiet: boolean }) {
      const counted = bar(columns);
      const below = counted === undefined ? [] : [palette.dim(counted)];
      if (isQuiet) {
        questionPanel.unseen();
        return below.length > 0 ? blockRows(below, columns) : undefined;
      }
      const height = rows() - 1 - below.length;
      const above = activityLine(columns);
      const steered = inputRows(columns);
      const apart = aboveQuestion();
      const fits = above !== undefined && (steered.length === 0 || steered.length + apart.length + 2 <= height);
      const hinted = questionPanel.isShown() ? [] : hint.rows(columns).map((row) => keyed(row, palette));
      const hasRoom = hinted.length + steered.length + 2 <= height;
      const over = [...(fits ? [above, ...apart] : []), ...(hasRoom ? hinted : [])];
      const lines = [...blockRows(over, columns), ...steered, ...blockRows(below, columns)];
      return lines.length > 0 ? lines : undefined;
    },
  };
}
