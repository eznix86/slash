import type { Conversation, EntryId } from "~/agent/conversation.ts";
import type { ModelChoice } from "~/config/settings.ts";
import type { TimedBy } from "~/console/measurements.ts";

export type Leaving = { draft: string; pending?: string };

export type SendAway = { send: (leaving: Leaving) => void; atPrompt: () => void };

export type Opened = { conversation: Conversation; model: ModelChoice } & (
  | { kind: "local"; sendAway?: SendAway }
  | {
      kind: "hosted";
      gone: AbortSignal;
      sawEnd: (through: EntryId) => Promise<void>;
      sendAway: SendAway;
      timedBy: TimedBy;
    }
);

export const goneOf = (opened: Opened) => (opened.kind === "hosted" ? opened.gone : undefined);

export const timerOf = (opened: Opened) => (opened.kind === "hosted" ? opened.timedBy : undefined);
