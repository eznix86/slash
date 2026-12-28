import { cut } from "~/console/rendering/cut.ts";
import { keyed } from "~/console/rendering/key-names.ts";
import type { Palette } from "~/console/rendering/palette.ts";
import { formatTokens } from "~/console/measurements.ts";

export type ActivityStatus = {
  word: string;
  tokens?: { input: number; output: number };
  context?: { tokens: number; contextWindow?: number };
  asides?: string[];
  on?: string;
  isStoppable?: boolean;
};

export const QUIET_MS = 150;
const BLINK_MS = 500;
const SECOND_MS = 1000;

export type ActivityOptions = { repaint: () => void; palette: Palette; isStill?: () => boolean };

export function createActivity({ repaint, palette, isStill = () => false }: ActivityOptions) {
  let status: ActivityStatus = { word: "Thinking" };
  let startedAt = Date.now();
  let delay: Timer | undefined;
  let change: Timer | undefined;
  let isVisible = false;

  function animate() {
    repaint();
    const period = isStill() ? SECOND_MS : BLINK_MS;
    change = setTimeout(animate, period - ((Date.now() - startedAt) % period));
  }

  function show(next: ActivityStatus) {
    status = next;
    if (isVisible) return repaint();
    delay ??= setTimeout(() => {
      isVisible = true;
      animate();
    }, QUIET_MS);
  }

  return {
    startRun(since = Date.now()) {
      startedAt = since;
      status = { word: "Thinking" };
    },
    show,
    later: () => show(status),
    isStoppable: () => status.isStoppable === true,
    hide() {
      clearTimeout(delay);
      clearTimeout(change);
      delay = change = undefined;
      isVisible = false;
    },
    line(columns: number, asides: string[] = []) {
      if (!isVisible) return undefined;
      const elapsed = Date.now() - startedAt;
      const isLit = isStill() || Math.floor(elapsed / BLINK_MS) % 2 === 0;
      const bullet = isLit ? palette.accent("•") : " ";
      const seconds = ` (${Math.floor(elapsed / 1000)}s)`;
      const { tokens, context } = status;
      const size = formatTokens(context ?? {});
      const sized = size ? ` · ${size}` : "";
      const counts = tokens ? ` · ↑${compact(tokens.input)} ↓${compact(tokens.output)}` : "";
      const spare = columns - 2 - seconds.length - Bun.stringWidth(status.word);
      const figures = [sized + counts, sized].find((one) => Bun.stringWidth(one) <= spare) ?? "";
      const word = cut(status.word, columns - 3 - seconds.length);
      const line = `${bullet} ${palette.muted(word + seconds)}${palette.dim(figures)}`;
      let added = "";
      const on = status.on === undefined ? [] : [`on ${status.on}`];
      for (const aside of [...on, ...(status.asides ?? []), ...asides]) {
        const longer = `${added} · ${aside}`;
        if (Bun.stringWidth(line) + Bun.stringWidth(longer) <= columns) added = longer;
      }
      return added ? `${line}${keyed(added, palette)}` : line;
    },
  };
}

function compact(tokens: number) {
  if (tokens < 1000) return String(tokens);
  return tokens < 1_000_000 ? `${(tokens / 1000).toFixed(1)}k` : `${(tokens / 1_000_000).toFixed(1)}M`;
}
