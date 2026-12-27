import type { RunFailure } from "~/agent/conversation.ts";
import { openSteeredRun, type Settled } from "~/agent/steered-run.ts";
import { type Waits, waitForJobs } from "~/agent/jobs/waiting.ts";
import { withStep } from "~/agent/next-step.ts";
import { type Following, followTranscript } from "~/agent/transcript/follow.ts";
import { type Interrupt, Interrupted } from "~/support/interrupt.ts";
import type { Ran } from "~/support/user-command.ts";

export async function finishUnfinishedRun(following: Following, interrupt: Interrupt) {
  const { conversation, terminal } = following;
  terminal.note("Resuming the unfinished run");
  const failure = await followToIdle(following, interrupt, () => conversation.resume());
  if (failure) terminal.warn(`The unfinished run failed (${failure.reason})`);
  return failure;
}

export async function joinRun(following: Following, interrupt: Interrupt) {
  const failure = await followToIdle(following, interrupt);
  if (!failure) return;
  if (failure.reason === "aborted") throw new Interrupted();
  throw new Error(failureLine(failure));
}

async function followToIdle(following: Following, interrupt: Interrupt, begin?: () => Promise<void>) {
  const { conversation, terminal, beside } = following;
  using steered = openSteeredRun({ conversation, terminal, interrupt, beside });
  await steered.adoptQueued();
  let settled: Settled[] = [];
  let failure: RunFailure | undefined;
  try {
    await followTranscript(following, async () => {
      await begin?.();
      await steered.start();
      await conversation.waitUntilIdle();
      failure = await conversation.runFailure();
      if (failure) steered.close();
      settled = await steered.settle();
    });
  } finally {
    steered.handBack(settled);
  }
  await interrupt.throwIfRequested();
  return failure;
}

export function failureLine({ reason, detail }: RunFailure) {
  return `Run failed (${reason})${detail === undefined ? "" : `: ${withStep(detail)}`}`;
}

export type Answering = Following & { ownPrompt: string; ran?: Ran; waits?: Waits };

export async function answer(following: Answering, interrupt: Interrupt) {
  const { conversation, terminal, ownPrompt, ran, waits, beside } = following;
  await interrupt.throwIfRequested();
  using steered = openSteeredRun({ conversation, terminal, interrupt, beside });
  let settled: Settled[] = [];
  let woken: RunFailure | undefined;
  try {
    await followTranscript(following, async () => {
      await steered.start(ownPrompt, ran);
      settled = await steered.settle(waits && ((sent) => waitForJobs(following, waits, interrupt, sent)));
      if (waits) woken = await conversation.runFailure();
    });
  } finally {
    steered.handBack(settled);
  }
  await interrupt.throwIfRequested();
  for (const one of settled) {
    if (one.kind === "answered" || one.kind === "rejected") continue;
    if (one.kind === "dropped" && one.text !== undefined) continue;
    throw new Error(failureLine(one));
  }
  if (woken) throw new Error(failureLine(woken));
}
