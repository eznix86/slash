import type { CompactionOutcome } from "~/agent/compaction-outcome.ts";
import type { Conversation } from "~/agent/conversation.ts";
import { idleCompaction } from "~/commands/compaction/idle-compaction.ts";
import type { Clock } from "~/support/clock.ts";

export type WaitingCompactionOptions = { clock: Clock; isWatched: () => boolean };

export function waitingCompaction({ clock, isWatched }: WaitingCompactionOptions) {
  let waiting: AbortController | undefined;
  let unseen: CompactionOutcome | undefined;

  const stop = () => waiting?.abort();

  function keepingUnseen({ idleDue, compact }: Conversation): Pick<Conversation, "idleDue" | "compact"> {
    return {
      idleDue,
      async compact(request) {
        const outcome = await compact(request);
        if (outcome.kind === "compacted" && !isWatched()) unseen = outcome;
        return outcome;
      },
    };
  }

  return {
    stop,
    start(agent: Conversation) {
      stop();
      waiting = new AbortController();
      const compaction = idleCompaction({ conversation: keepingUnseen(agent), clock, draft: () => "" });
      void compaction(waiting.signal).catch(() => {});
    },
    takeUnseen() {
      const outcome = unseen;
      unseen = undefined;
      return outcome;
    },
  };
}
