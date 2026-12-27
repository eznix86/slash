import type { Conversation, Stopped } from "~/agent/conversation.ts";
import type { StopKey } from "~/console/question-panel.ts";
import type { Terminal } from "~/console/terminal.ts";
import type { Clock } from "~/support/clock.ts";
import { counted } from "~/support/counted.ts";

export const AGAIN_MS = 3000;

export type StopPressOptions = {
  conversation: Pick<Conversation, "stopFront">;
  terminal: Pick<Terminal, "closeQuestion" | "isWriting" | "isStandingBy" | "note" | "ignoreStops">;
  clock: Clock;
  stop: () => void;
};

const SETTLING = "Nothing was stopped · again stops the answer";

export function stoppedLine({ commands, subagents }: Stopped) {
  const parts = [commands > 0 && counted(commands, "command"), subagents > 0 && counted(subagents, "subagent")].filter(
    Boolean,
  );
  return `Stopped ${parts.join(" and ")} · again stops the answer`;
}

export function createStopPress({ conversation, terminal, clock, stop }: StopPressOptions) {
  let againUntil = 0;
  let spentUntil = 0;
  let isOver = false;

  function spend() {
    spentUntil = againUntil;
  }

  function stopAll() {
    againUntil = 0;
    spentUntil = 0;
    stop();
  }

  async function stopInFront(pressed: number) {
    const stopped = await conversation.stopFront().catch(() => undefined);
    if (isOver || againUntil !== pressed) return;
    if (stopped && stopped.commands + stopped.subagents > 0) {
      spentUntil = pressed;
      return terminal.note(stoppedLine(stopped));
    }
    if (!stopped?.settling) return stopAll();
    spentUntil = pressed;
    terminal.note(SETTLING);
  }

  return {
    press(key: StopKey) {
      const isHarmless = key === "escape" && (terminal.isWriting() || terminal.isStandingBy());
      if (!isHarmless && clock.now() < againUntil) return stopAll();
      const closed = terminal.closeQuestion(key);
      if (closed === "stepped" || closed === "stops" || (closed === "none" && isHarmless)) return;
      againUntil = clock.now() + AGAIN_MS;
      if (closed === "closed") return spend();
      void stopInFront(againUntil);
    },
    [Symbol.dispose]() {
      isOver = true;
      const until = spentUntil;
      terminal.ignoreStops(() => clock.now() < until);
    },
  };
}
