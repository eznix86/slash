import { DEFAULT_COMPACTION_POLICY } from "@earendil-works/pi-durable";
import { COMMAND_NAME } from "~/config/name.ts";

const CHARACTERS_PER_TOKEN = 4;
const SMALLEST_RESERVE = 4096;
const SMALLEST_COMPACTED_WINDOW = 2 * SMALLEST_RESERVE;

export function compactionFor(contextWindow: number, compactAt?: number) {
  const { reserveTokens, keepRecentTokens, backgroundTokens } = DEFAULT_COMPACTION_POLICY;
  const usable = compactAt === undefined ? contextWindow : Math.min(compactAt, contextWindow || compactAt);
  const share = usable > 0 ? Math.floor(usable / 4) : Number.POSITIVE_INFINITY;
  const reserve = Math.min(reserveTokens, Math.max(windowShare(contextWindow), SMALLEST_RESERVE));
  const early = compactAt === undefined || contextWindow <= 0 ? 0 : contextWindow - reserve - compactAt;
  return {
    ...(isTooSmallToCompact(contextWindow) ? { enabled: false } : {}),
    reserveTokens: reserve,
    keepRecentTokens: Math.min(keepRecentTokens, share),
    backgroundTokens: Math.max(Math.min(backgroundTokens, windowShare(contextWindow)), early),
  };
}

function windowShare(contextWindow: number) {
  return contextWindow > 0 ? Math.floor(contextWindow / 4) : Number.POSITIVE_INFINITY;
}

function isTooSmallToCompact(contextWindow: number) {
  return contextWindow > 0 && contextWindow < SMALLEST_COMPACTED_WINDOW;
}

export type Crowded = { kind: "window" | "compactAt"; warning: string };

export function crowdedContext(
  contextWindow: number,
  sentWithEveryRequest: string,
  compactAt?: number,
): Crowded | undefined {
  if (isTooSmallToCompact(contextWindow)) {
    const warning =
      `A context of ${contextWindow} tokens is too small to summarize a long conversation. ` +
      `Start a new session with ${COMMAND_NAME} new when it is full, or use a model with more context.`;
    return { kind: "window", warning };
  }
  const tokens = Math.ceil(sentWithEveryRequest.length / CHARACTERS_PER_TOKEN);
  if (contextWindow > 0 && !leavesRoom(contextWindow, tokens)) {
    const warning =
      `The instructions and tools take about ${tokens} of the ${contextWindow} tokens of context, ` +
      "so little is left for the conversation. Shorten AGENTS.md or use a model with more context.";
    return { kind: "window", warning };
  }
  if (compactAt === undefined || leavesRoom(compactAt, tokens)) return undefined;
  const warning =
    `compact-at of ${compactAt} tokens is not used: the instructions and tools take about ${tokens} of them. ` +
    `Set a larger amount with ${COMMAND_NAME} settings compact-at, or shorten AGENTS.md.`;
  return { kind: "compactAt", warning };
}

function leavesRoom(limit: number, taken: number) {
  const { reserveTokens, keepRecentTokens } = compactionFor(limit);
  return taken <= limit - reserveTokens - keepRecentTokens;
}
