import { clean } from "~/console/rendering/clean.ts";
import { painterFor } from "~/console/rendering/code-colors.ts";
import type { Palette } from "~/console/rendering/palette.ts";

const FENCE_LABEL = /┌─ \x1b\[0m\x1b\[2m\x1b\[3m([^\x1b]+)/;
const CODE_BAR = "\x1b[2m│ \x1b[0m";

export function renderMarkdown(markdown: string, { columns, palette }: { columns: number; palette: Palette }) {
  const rendered = Bun.markdown.ansi(clean(markdown), { columns, colors: palette.colors });
  return palette.colors ? paintFences(rendered, palette) : rendered;
}

function paintFences(rendered: string, palette: Palette) {
  let paint: ((line: string) => string) | undefined;
  return rendered
    .split("\n")
    .map((line) => {
      const bar = paint ? line.indexOf(CODE_BAR) : -1;
      if (paint && bar >= 0) {
        const code = bar + CODE_BAR.length;
        return line.slice(0, code) + paint(Bun.stripANSI(line.slice(code)));
      }
      const label = FENCE_LABEL.exec(line)?.[1];
      paint = label === undefined ? undefined : painterFor(label, palette);
      return line;
    })
    .join("\n");
}
