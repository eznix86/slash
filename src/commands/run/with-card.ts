import { goneOf, type Opened } from "~/commands/run/opened.ts";
import { blockedLine } from "~/console/blocked-line.ts";
import type { Terminal } from "~/console/terminal.ts";
import { Departed } from "~/support/interrupt.ts";

type Commands = { undo: string; blocked: string };

export async function withCard<T>(opened: Opened, terminal: Terminal, commands: Commands, answering: () => Promise<T>) {
  try {
    return await answering();
  } catch (error) {
    if (!(error instanceof Departed) && !goneOf(opened)?.aborted) {
      const figures = await opened.conversation.figures().catch(() => undefined);
      if (figures?.changed) terminal.changes(figures.changed, commands.undo);
      if (figures?.blocked) {
        const { blocked, notRun } = figures;
        terminal.showNotice([blockedLine({ blocked, notRun }, commands.blocked)]);
      }
    }
    throw error;
  }
}
