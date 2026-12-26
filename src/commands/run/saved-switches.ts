import type { Conversation } from "~/agent/conversation.ts";
import type { App } from "~/app.ts";
import type { ModelChoice } from "~/config/settings.ts";
import type { Thinking } from "~/tasks/protocol.ts";

export async function useSavedDetails({ terminal, settings }: App) {
  if (terminal.showsDetails) terminal.useDetails(await settings.showsDetails(), settings.saveShowsDetails);
}

type ThinkingKey = { model: ModelChoice; thinking: Thinking };

export function withThinkingKey(app: App, conversation: Conversation, { model, thinking }: ThinkingKey): Conversation {
  const switching = app.terminal.useThinking({
    ...thinking,
    async apply(level) {
      await Promise.all([conversation.setThinking(level), app.settings.saveThinking(model, level)]);
    },
  });
  return {
    ...conversation,
    async [Symbol.asyncDispose]() {
      await using _conversation = conversation;
      await switching[Symbol.asyncDispose]();
    },
  };
}
