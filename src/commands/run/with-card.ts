import { goneOf, type Opened } from "~/commands/run/opened.ts";
import type { Terminal } from "~/console/terminal.ts";
import { Departed } from "~/support/interrupt.ts";

export async function withCard<T>(opened: Opened, terminal: Terminal, undo: string, answering: () => Promise<T>) {
  try {
    return await answering();
  } catch (error) {
    if (!(error instanceof Departed) && !goneOf(opened)?.aborted) {
      const figures = await opened.conversation.figures().catch(() => undefined);
      if (figures?.changed) terminal.changes(figures.changed, undo);
    }
    throw error;
  }
}
