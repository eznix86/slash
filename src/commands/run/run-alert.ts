import type { Conversation } from "~/agent/conversation.ts";
import { lastRunPrompt } from "~/agent/last-run-prompt.ts";
import type { App } from "~/app.ts";
import { foregroundAlert } from "~/commands/host/alerts.ts";
import type { Terminal } from "~/console/terminal.ts";
import type { Clock } from "~/support/clock.ts";
import { titleOfPrompt } from "~/tasks/record.ts";

const LONG_RUN_MS = 10_000;

export type RunAlertOptions = {
  conversation: Conversation;
  terminal: Terminal;
  clock: Clock;
  alert: App["alert"];
};

export function timedRun({ conversation, terminal, clock, alert }: RunAlertOptions) {
  const startedAt = clock.now();
  return async (ending: "finished" | "failed", prompt: string | undefined) => {
    if (!terminal.isInteractive || clock.now() - startedAt <= LONG_RUN_MS) return;
    const sent = prompt ?? (await lastRunPrompt(conversation).catch(() => undefined));
    if (sent === undefined) return;
    const subject = { session: conversation.session, folder: process.cwd(), title: titleOfPrompt(sent) };
    await alert(foregroundAlert(ending, subject));
  };
}
