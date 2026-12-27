import type { Conversation } from "~/agent/conversation.ts";
import { showCompaction } from "~/commands/compaction/compaction-line.ts";
import { steeredCompaction } from "~/commands/command-line/words.ts";
import type { Terminal } from "~/console/terminal.ts";
import { describeFailure } from "~/support/interrupt.ts";

export function compactingWhenAsked(terminal: Terminal, conversation: Conversation) {
  const asked: Promise<void>[] = [];

  function compact(instructions: string | undefined) {
    const shown = conversation.compact({ kind: "asked", instructions }).then(
      (outcome) => showCompaction(terminal, outcome),
      (error: unknown) => terminal.fail(describeFailure(error)),
    );
    asked.push(shown);
  }

  return {
    terminal: {
      ...terminal,
      openSteering: (send, sendNow) =>
        terminal.openSteering((text, mode) => {
          const request = steeredCompaction(text);
          if (request) compact(request.instructions);
          else send(text, mode);
        }, sendNow),
    } satisfies Terminal as Terminal,
    shown: async () => void (await Promise.all(asked)),
  };
}
