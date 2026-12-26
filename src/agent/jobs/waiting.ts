import { awaited, type ConversationStatus, countJobs, isQuiet } from "~/agent/jobs/status.ts";
import type { Conversation } from "~/agent/conversation.ts";
import type { Terminal } from "~/console/terminal.ts";
import type { Interrupt } from "~/support/interrupt.ts";

export type Waits = { canBeSentAway: boolean };

type Waiting = { conversation: Conversation; terminal: Terminal };

export type Waited = "moreToSettle" | "nothingLeft";

export async function waitForJobs(
  { conversation, terminal }: Waiting,
  { canBeSentAway }: Waits,
  interrupt: Interrupt,
  sent: Promise<void>,
): Promise<Waited> {
  if ((await interrupt.abortIfRequested()) || (await conversation.runFailure())) return "nothingLeft";
  const status = await conversation.status();
  if (isQuiet(status, "leftOut")) {
    terminal.standBy(undefined);
    return stopEndless(conversation, status);
  }
  const jobs = awaited(status, "leftOut");
  if (status.isRunning) terminal.standBy(undefined);
  else if (jobs.length > 0) {
    const ways = ["ctrl+c stops", ...(canBeSentAway ? ["ctrl+b background"] : [])];
    terminal.standBy({ word: `Waiting for ${countJobs(jobs)}`, asides: terminal.isInteractive ? ways : [] });
  }
  await Promise.race([conversation.status(JSON.stringify(status)), sent]);
  return "moreToSettle";
}

async function stopEndless(conversation: Conversation, { jobs }: ConversationStatus): Promise<Waited> {
  if (jobs.length === 0) return "nothingLeft";
  await conversation.stopJobs("end");
  return "moreToSettle";
}
