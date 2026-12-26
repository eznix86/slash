import { createPacer } from "~/console/rendering/pacer.ts";
import { clean } from "~/console/rendering/clean.ts";
import type { Palette } from "~/console/rendering/palette.ts";
import type { Row } from "~/console/rendering/rows.ts";

export type ThoughtOptions = { palette: Palette; now: () => number; frameMs: number; maxLagMs: number };

export function createThought({ palette, now, frameMs, maxLagMs }: ThoughtOptions) {
  let text = "";
  let shown = 0;
  let printed = 0;
  let printedBelow = 0;
  let isPassed = false;
  let pacer = createPacer({ frameMs, maxLagMs });

  function rows(columns: number): Row[] {
    const source = clean(text.slice(0, shown)).replace(/^\n+|\s+$/g, "");
    if (isPassed || !source) return [];
    const wrapped = Bun.wrapAnsi(source.replaceAll("\t", "    "), columns, { hard: true, trim: false }).split("\n");
    let left = printed;
    const start = wrapped.findIndex((line) => (left -= visible(line)) < 0);
    if (start < 0) return [];
    return wrapped.slice(start).map((line) => ({ text: palette.dim(line), continued: false }));
  }

  function unprinted() {
    const source = clean(text).trim();
    let left = printed + printedBelow;
    let at = 0;
    while (left > 0 && at < source.length) if (/\S/.test(source[at++]!)) left--;
    return source.slice(at).trim();
  }

  function catchUp() {
    shown = text.length;
    pacer.skipTo(shown);
  }

  return {
    rows,
    catchUp,
    unprinted,
    exists: () => clean(text).trim() !== "",
    isInReach: () => !isPassed && unprinted() !== "",
    isWaiting: () => pacer.isWaiting(text),
    wasPrinted: () => printed > 0,
    append(chunk: string) {
      text += chunk;
      pacer.receive(text.length, now());
    },
    advance() {
      shown = pacer.release(text, now());
    },
    keep(above: Row[]) {
      printed += above.reduce((sum, row) => sum + visible(row.text), 0);
    },
    passBy() {
      isPassed = true;
    },
    takePassed() {
      if (!isPassed) return "";
      const rest = unprinted();
      printedBelow += visible(rest);
      return rest;
    },
    reset() {
      text = "";
      shown = printed = printedBelow = 0;
      isPassed = false;
      pacer = createPacer({ frameMs, maxLagMs });
    },
  };
}

function visible(line: string) {
  return Bun.stripANSI(line).replace(/\s/g, "").length;
}
