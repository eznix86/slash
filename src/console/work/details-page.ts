import type { Palette } from "~/console/rendering/palette.ts";
import type { Journal } from "~/console/work/journal.ts";
import { livePage } from "~/console/work/live-page.ts";
import type { Page } from "~/console/work/page.ts";
import { createRunView } from "~/console/work/run-view.ts";

const LIVE = "live · ↑↓ scroll · esc back";
const RESTING = "↑↓ scroll · esc back";
const DROPPED = "  Earlier lines are not kept";
const REFRESH_MS = 250;

export type DetailsPageOptions = {
  palette: Palette;
  journal: Journal;
  activity: (columns: number) => string | undefined;
  isWorking: () => boolean;
  isStill?: () => boolean;
};

export function detailsPage({ palette, journal, activity, isWorking, isStill }: DetailsPageOptions): Page {
  const source = {
    title: () => "Details",
    isEnded: () => false,
    footer: () => (isWorking() ? LIVE : RESTING),
    show({ size, repaint }: Parameters<Page["open"]>[0]) {
      let isShowing = false;
      const view = createRunView({
        palette,
        details: { shown: true },
        size,
        repaint: () => void (isShowing && repaint()),
        kept: Infinity,
        height: () => Infinity,
        isStill,
      });
      const watched = journal.watch(view);
      isShowing = true;
      const ticking = setInterval(repaint, REFRESH_MS);
      return {
        body: () => (journal.isCut() ? [palette.dim(DROPPED), "", ...view.rows()] : view.rows()),
        activity,
        close() {
          isShowing = false;
          clearInterval(ticking);
          watched[Symbol.dispose]();
          view.close();
        },
      };
    },
  };
  return { ...livePage(source, palette), closesOnDetails: true, keepsTyped: true };
}
