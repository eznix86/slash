import { createThought } from "~/console/components/thought.ts";
import type { Palette } from "~/console/rendering/palette.ts";
import { closeOpenSyntax, openFence } from "~/console/rendering/close-syntax.ts";
import { renderMarkdown } from "~/console/rendering/markdown.ts";
import { createPacer } from "~/console/rendering/pacer.ts";
import { type Row, toRows } from "~/console/rendering/rows.ts";
import type { Block } from "~/console/rendering/screen.ts";

export const FRAME_MS = 16;
const MAX_LAG_MS = 300;

export type MessageOptions = {
  palette: Palette;
  details: { shown: boolean };
  now: () => number;
  write?: (frame: string) => void;
};

const BLANK: Row = { text: "", continued: false };

export function createMessage({ palette, details, now, write }: MessageOptions) {
  const { colors } = palette;
  const thought = createThought({ palette, now, frameMs: FRAME_MS, maxLagMs: MAX_LAG_MS });
  let text = "";
  let above = 0;
  let shown = 0;
  let frozen = 0;
  let isComplete = false;
  let pacer = createPacer({ frameMs: FRAME_MS, maxLagMs: MAX_LAG_MS });

  const thoughtRows = (columns: number) => (details.shown ? thought.rows(columns) : []);

  function textRows(columns: number) {
    if (shown <= frozen) return [];
    const visible = text.slice(above, shown);
    const source = isComplete ? visible : closeOpenSyntax(visible);
    return toRows(renderMarkdown(source, { columns, colors }), columns);
  }

  const hasText = () => text.length > 0 || thoughtRows(80).length > 0;

  const block: Block = {
    kind: "text",
    write,
    canMoveDown: () => shown <= frozen && thoughtRows(80).length === 0,
    rows(columns) {
      const thinking = thoughtRows(columns);
      const answer = textRows(columns);
      const isApart = answer.length > 0 && (thinking.length > 0 || thought.wasPrinted());
      return [...thinking, ...(isApart ? [BLANK] : []), ...answer];
    },
    release(scrolledOff, columns) {
      const thinking = thoughtRows(columns);
      if (scrolledOff.length <= thinking.length) {
        thought.keep(scrolledOff);
        return [];
      }
      const lead = thinking.length > 0 ? thinking.length + 1 : thought.wasPrinted() ? 1 : 0;
      thought.keep(thinking);
      thought.passBy();
      return [...(thought.wasPrinted() ? [BLANK] : []), ...scrolledOff.slice(lead)];
    },
    resume(scrolledOff, next) {
      let left = visibleLength(scrolledOff);
      const start = next.findIndex((row) => (left -= visibleLength([row])) < 0);
      return start < 0 ? next.length : start;
    },
    freeze() {
      thought.keep(thoughtRows(80));
      if (shown > 0) thought.passBy();
      frozen = shown;
      above = startOfBlock(text.slice(0, shown));
    },
  };

  return {
    block,
    hasText,
    thought,
    isWaiting: () => pacer.isWaiting(text) || (details.shown && thought.isWaiting()),
    append(chunk: string) {
      text += chunk;
      pacer.receive(text.length, now());
    },
    think(chunk: string) {
      thought.append(chunk);
    },
    advance() {
      if (details.shown) thought.advance();
      else thought.catchUp();
      shown = pacer.release(text, now());
    },
    catchUpThought: thought.catchUp,
    catchUp() {
      thought.catchUp();
      shown = text.length;
      pacer.skipTo(shown);
    },
    complete() {
      thought.catchUp();
      shown = text.length;
      isComplete = true;
    },
    reset() {
      thought.reset();
      text = "";
      above = shown = frozen = 0;
      isComplete = false;
      pacer = createPacer({ frameMs: FRAME_MS, maxLagMs: MAX_LAG_MS });
    },
  };
}

export type Message = ReturnType<typeof createMessage>;

function visibleLength(rows: Row[]) {
  return rows.reduce((sum, row) => sum + Bun.stripANSI(row.text).replace(/\s/g, "").length, 0);
}

function startOfBlock(markdown: string) {
  for (let at = markdown.lastIndexOf("\n\n"); at >= 0; at = markdown.lastIndexOf("\n\n", at - 1)) {
    if (!openFence(markdown.slice(0, at))) return at + 2;
    if (at === 0) break;
  }
  return 0;
}
