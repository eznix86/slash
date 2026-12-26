import type { Terminal } from "~/console/terminal.ts";

export function sayUnread(terminal: Terminal, count: number) {
  if (count === 0) return;
  const entries = count === 1 ? "1 entry could not be read and was" : `${count} entries could not be read and were`;
  terminal.warn(`${entries} skipped`);
}
