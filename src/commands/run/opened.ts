import type { Conversation } from "~/agent/conversation.ts";
import type { ModelChoice } from "~/config/settings.ts";

export type Leaving = { draft: string; pending?: string };

export type SendAway = { send: (leaving: Leaving) => void; atPrompt: () => void };

export type Opened = { conversation: Conversation; model: ModelChoice } & (
  { kind: "local"; sendAway?: SendAway } | { kind: "hosted"; gone: AbortSignal; sendAway: SendAway }
);

export const goneOf = (opened: Opened) => (opened.kind === "hosted" ? opened.gone : undefined);
