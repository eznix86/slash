import type { Changes, TerminalState } from "~/agent/terminals/live.ts";
import type { VirtualScreen } from "~/console/rendering/virtual-screen.ts";

const QUIET_MS = 400;
const UNANSWERED_MS = 1000;
const BLANK_MS = 4000;
const APPEARED_QUIET_MS = 100;
const AFTER_MATCH_MS = 1000;
const LOOK_AGAIN_MS = 50;

export type Mark = { outputs: number; at: number };

export type Wait = { until?: string; milliseconds: number };

export type Waiting = Wait & { seen?: number; after?: Mark };

export type Settled = "quiet" | "appeared" | "missing" | "ended";

type Watched = { screen: VirtualScreen; state: () => TerminalState; changes: Changes };

export function createWaiting({ screen, state, changes }: Watched) {
  let outputs = 0;
  let outputAt = 0;
  const mark = (): Mark => ({ outputs, at: performance.now() });

  function occurrences(text: string) {
    const sought = text
      .split("\n")
      .map((line) => line.trimEnd())
      .join("\n");
    if (!sought) return 0;
    return [...screen.peekScrolled(), ...screen.lines()].join("\n").split(sought).length - 1;
  }

  function quietNeeded(after: Mark | undefined) {
    if (!after) return QUIET_MS;
    if (screen.lines().length === 0) return BLANK_MS;
    return outputs === after.outputs ? UNANSWERED_MS : QUIET_MS;
  }

  async function settle(waiting: Waiting, signal?: AbortSignal): Promise<Settled> {
    const { until, milliseconds, after } = waiting;
    const startedAt = performance.now();
    let seen = waiting.seen ?? 0;
    let appearedAt: number | undefined;
    for (;;) {
      signal?.throwIfAborted();
      if (state().kind === "ended") return "ended";
      const now = performance.now();
      const isLate = now - startedAt >= milliseconds;
      if (until !== undefined) {
        const found = occurrences(until);
        if (found > seen) appearedAt ??= now;
        seen = Math.min(seen, found);
      }
      const quietFor = now - Math.max(outputAt, after?.at ?? 0);
      if (until === undefined) {
        if (quietFor >= quietNeeded(after) || isLate) return "quiet";
      } else if (appearedAt !== undefined) {
        if (quietFor >= APPEARED_QUIET_MS || now - appearedAt >= AFTER_MATCH_MS || isLate) return "appeared";
      } else if (isLate) return "missing";
      await changes.within(LOOK_AGAIN_MS);
    }
  }

  return {
    mark,
    occurrences,
    settle,
    heard() {
      outputs++;
      outputAt = performance.now();
    },
  };
}

export type Waits = ReturnType<typeof createWaiting>;
