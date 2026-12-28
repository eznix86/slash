import { typed } from "~/console/prompts/keys.ts";
import { createPressAgain } from "~/console/prompts/press-again.ts";
import { cut } from "~/console/rendering/cut.ts";
import type { Palette } from "~/console/rendering/palette.ts";
import type { Page, PageControls } from "~/console/work/page.ts";
import { createScroll } from "~/console/work/scroll.ts";
import { counted } from "~/support/counted.ts";
import { keyed } from "~/console/rendering/key-names.ts";
import { keyLines, keyRoom } from "~/console/rendering/key-rows.ts";
import { gap } from "~/console/rendering/spacing.ts";

const LIVE = "live · ctrl+o details · x twice stops · esc back";
const AGAIN = "press x again to stop";
const ENDED = "ended · esc back";
const AROUND_BODY = 2;

export type Shown = {
  body: (columns: number) => string[];
  activity?: (columns: number) => string | undefined;
  close: () => void;
};

export type LiveSource = {
  title: () => string;
  isEnded: () => boolean;
  show: (controls: PageControls) => Shown;
  stop?: () => void;
  footer?: () => string;
};

export function livePage(source: LiveSource, palette: Palette): Page {
  const marks = createPressAgain();
  const scroll = createScroll();
  let controls: PageControls | undefined;
  let shown: Shown | undefined;

  function footer(unseen: number) {
    if (marks.marked() && !source.isEnded()) return AGAIN;
    if (unseen > 0) return `↓ ${counted(unseen, "new line")} · esc back`;
    return source.footer?.() ?? (source.isEnded() ? ENDED : LIVE);
  }

  function redraw() {
    shown?.close();
    shown = controls && source.show(controls);
  }

  return {
    lines({ columns, rows }, news) {
      const activity = shown?.activity?.(columns);
      const above = activity ? [activity] : [];
      const apart = gap(rows);
      const room = (keys: number) => Math.max(0, rows - AROUND_BODY - apart.length * 2 - above.length - keys);
      const all = shown?.body(columns) ?? [];
      const hinted = (unseen: number) => keyLines(footer(unseen), columns, keyRoom(rows));
      const taken = hinted(0).length;
      const { lines, unseen } = scroll.window(all, room(taken));
      const below = [...above, ...(news ? [news] : []), ...hinted(unseen).map((line) => keyed(line, palette))];
      return [palette.text(cut(source.title(), columns)), ...apart, ...lines, ...apart, ...below];
    },
    press(key) {
      marks.hold();
      const { stop } = source;
      if (stop && typed(key) === "x" && !source.isEnded()) {
        marks.press("stop", () => {
          stop();
          controls?.repaint();
        });
      } else {
        marks.forget();
        scroll.press(key);
      }
      controls?.repaint();
    },
    open(given) {
      controls = given;
      redraw();
      return {
        [Symbol.dispose]() {
          marks.hold();
          shown?.close();
          shown = undefined;
          controls = undefined;
        },
      };
    },
    redraw,
  };
}
