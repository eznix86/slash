import type { CompactionOutcome } from "~/agent/compaction-outcome.ts";
import type { Conversation } from "~/agent/conversation.ts";
import type { Clock } from "~/support/clock.ts";

const TYPING_PAUSE_MS = 10_000;

export type IdleOptions = {
  conversation: Pick<Conversation, "idleDue" | "compact">;
  clock: Clock;
  draft: () => string;
};

export function idleCompaction({ conversation, clock, draft }: IdleOptions) {
  let running: Promise<CompactionOutcome> | undefined;

  async function sleep(milliseconds: number, signal: AbortSignal) {
    signal.throwIfAborted();
    const rung = Promise.withResolvers<void>();
    using _timer = clock.after(Math.max(0, milliseconds), rung.resolve);
    const onAbort = () => rung.reject(signal.reason);
    signal.addEventListener("abort", onAbort);
    try {
      await rung.promise;
    } finally {
      signal.removeEventListener("abort", onAbort);
    }
  }

  async function sleepUntil(time: number, signal: AbortSignal) {
    do await sleep(time - clock.now(), signal);
    while (clock.now() < time);
  }

  async function typingPauses(signal: AbortSignal) {
    for (let typed = draft(); typed; typed = draft()) {
      await sleep(TYPING_PAUSE_MS, signal);
      if (draft() === typed) return;
    }
  }

  return async function next(signal: AbortSignal) {
    if (!running) {
      const due = await conversation.idleDue();
      if (due === undefined) return undefined;
      await sleepUntil(due, signal);
      await typingPauses(signal);
      signal.throwIfAborted();
      running = conversation.compact({ kind: "idle" });
      running.catch(() => (running = undefined));
    }
    const outcome = await running;
    signal.throwIfAborted();
    running = undefined;
    return outcome;
  };
}

export type IdleCompaction = ReturnType<typeof idleCompaction>;
