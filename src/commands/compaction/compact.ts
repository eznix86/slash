import type { Conversation, EntryId } from "~/agent/conversation.ts";
import { watchListedSummaries } from "~/agent/listed-summaries.ts";
import type { App } from "~/app.ts";
import { claimAgent } from "~/commands/run/claim.ts";
import type { Action } from "~/commands/command-line/action.ts";
import { showCompaction } from "~/commands/compaction/compaction-line.ts";
import { COMMAND_NAME } from "~/config/name.ts";
import { formatCompaction } from "~/console/measurements.ts";
import type { Terminal } from "~/console/terminal.ts";
import { abortOnCtrlC, pressCtrlC } from "~/support/interrupt.ts";

type Summary<T> = { wait: () => Promise<T>; stop: () => Promise<void> };

async function showingSummary<T>(terminal: Terminal, { wait, stop }: Summary<T>) {
  using _cursor = terminal.hideCursor();
  using _keys = terminal.watchKeys("kept");
  using _escape = terminal.onStop(() => pressCtrlC(process.pid));
  await using _interrupt = abortOnCtrlC(stop);
  terminal.startRun(Date.now());
  if (terminal.isInteractive) terminal.standBy({ word: "Compacting", asides: ["esc stops"] });
  try {
    return await wait();
  } finally {
    terminal.standBy(undefined);
    terminal.rest();
  }
}

export async function compactNow(terminal: Terminal, conversation: Conversation, instructions?: string) {
  const outcome = await showingSummary(terminal, {
    wait: () => conversation.compact({ kind: "asked", instructions }),
    stop: () => conversation.stopCompaction(),
  });
  showCompaction(terminal, outcome);
}

export async function finishSummary(terminal: Terminal, conversation: Conversation, since: EntryId | undefined) {
  const summaries = await watchListedSummaries(conversation);
  let isStopped = false;
  try {
    if (summaries.isListed) {
      await showingSummary(terminal, {
        wait: summaries.ended,
        stop() {
          isStopped = true;
          return conversation.stopCompaction();
        },
      });
    }
  } finally {
    await summaries.stop();
  }
  for (const { from, to } of since === undefined ? [] : summaries.placedAfter(since)) {
    terminal.note(formatCompaction(await conversation.compactionSize(from, to)));
  }
  const failed = summaries.failure();
  if (failed !== undefined) showCompaction(terminal, { kind: "failed", reason: failed });
  else if (isStopped) showCompaction(terminal, { kind: "stopped" });
  return summaries.isListed;
}

export async function compactCommand(app: App, { place }: Extract<Action, { kind: "compact" }>) {
  const session = { kind: "current" } as const;
  await using claim = await claimAgent(app, place, session, { measures: "process" });
  const open = await claim.prepare({ place, session }, { announce: true });
  const { conversation } = await open();
  await using _conversation = conversation;
  if (conversation.hasUnfinishedRun) {
    throw new Error(`The last run did not finish. Resume it with ${COMMAND_NAME} -i, then compact`);
  }
  await compactNow(app.terminal, conversation);
}
