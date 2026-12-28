import { clean } from "~/console/rendering/clean.ts";
import { painterFor } from "~/console/rendering/code-colors.ts";
import type { Palette } from "~/console/rendering/palette.ts";

const FENCE_LABEL = /┌─ \x1b\[0m\x1b\[2m\x1b\[3m([^\x1b]+)/;
const CODE_BAR = "\x1b[2m│ \x1b[0m";
const QUOTE_BAR = "242";

export function renderMarkdown(markdown: string, { columns, palette }: { columns: number; palette: Palette }) {
  const light = palette.background() === "light";
  const rendered = Bun.markdown.ansi(clean(markdown), { columns, colors: palette.colors, light });
  if (!palette.colors) return rendered;
  return paintFences(palette.depth === "ansi-16" ? inSixteen(rendered) : rendered, palette);
}

function inSixteen(rendered: string) {
  return rendered
    .replace(/\x1b\[48;5;\d+m|\x1b\[49m/g, "")
    .replace(/\x1b\[38;5;(\d+)m([^\x1b]*)\x1b\[39m/g, (_, tone, part) => {
      return `\x1b[${tone === QUOTE_BAR ? "2" : "1"}m${part}\x1b[22m`;
    });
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
