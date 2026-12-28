export const HIDE_CURSOR = "\x1b[?25l";
export const SHOW_CURSOR = "\x1b[?25h";
export const ERASE_TO_LINE_END = "\x1b[K";
export const ERASE_TO_SCREEN_END = "\x1b[J";

export function cursorUp(rows: number) {
  return rows > 0 ? `\x1b[${rows}A` : "";
}

export function synchronized(frame: string) {
  if (process.env.TERM === "dumb") return frame;
  return `\x1b[?2026h${frame}\x1b[?2026l`;
}
