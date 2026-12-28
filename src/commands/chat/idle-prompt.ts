import { eachChange } from "~/agent/changes.ts";
import { type CompactionOutcome, isUnsaid } from "~/agent/compaction-outcome.ts";
import type { EntryId } from "~/agent/conversation.ts";
import type { ConversationStatus } from "~/agent/jobs/status.ts";
import type { IdleCompaction } from "~/commands/compaction/idle-compaction.ts";
import { blockedLine, type Stopped } from "~/console/blocked-line.ts";
import { hasWork, leaveQuestion, type LeftWork, workIn } from "~/commands/chat/leaving.ts";
import type { Chosen, Work } from "~/commands/work/work.ts";
import { refusedLine } from "~/commands/chat/refused-line.ts";
import type { Stay } from "~/commands/chat/stay.ts";
import { isExitLine, slashCommandIn, switchesIn } from "~/commands/command-line/words.ts";
import type { Draft, LeaveKey } from "~/console/prompts/message.ts";
import type { Terminal } from "~/console/terminal.ts";
import { Interrupted } from "~/support/interrupt.ts";

export type Idle = {
  seen: EntryId | undefined;
  draft: Draft;
  compaction: IdleCompaction;
  work: Work;
  blocked?: Stopped;
};

export type Next =
  | { kind: "sent"; text: string }
  | { kind: "woken"; noticed?: EntryId }
  | { kind: "noted" }
  | { kind: "asked" }
  | { kind: "compacted"; outcome: CompactionOutcome }
  | { kind: "chosen"; chosen: Chosen }
  | { kind: "left" };

class Woken extends Error {}
class Noted extends Error {}
class Asked extends Error {}
class ChoseRow extends Error {
  constructor(readonly chosen: Chosen) {
    super("chosen");
  }
}
class Compacted extends Error {
  constructor(readonly outcome: CompactionOutcome) {
    super("compacted");
  }
}

const newestToShow = ({ noticed, answered }: ConversationStatus) => Math.max(noticed ?? 0, answered ?? 0);

async function watchConversation(stay: Stay, { seen, compaction, work: shown }: Idle) {
  const woken = new AbortController();
  const left = new AbortController();
  let status = await stay.conversation.status().catch(() => undefined);

  const wake = (why: Error) => {
    woken.abort(why);
    return "stop" as const;
  };
  const follow = () =>
    eachChange(
      (...after) => stay.conversation.status(...after),
      (now) => {
        if (left.signal.aborted) return "stop";
        status = now;
        if (now.isRunning || newestToShow(now) > (seen ?? 0)) return wake(new Woken());
        if ((now.noted ?? 0) > (seen ?? 0)) return wake(new Noted());
      },
      status,
    );
  const listen = () =>
    eachChange(
      (...after) => stay.conversation.questions(...after),
      (questions) => {
        if (left.signal.aborted) return "stop";
        if (questions.length > 0) return wake(new Asked());
      },
    );
  async function compact() {
    const outcome = await compaction(left.signal);
    if (outcome && !isUnsaid(outcome)) woken.abort(new Compacted(outcome));
  }
  void compact().catch(() => {});
  void follow().catch(() => {});
  void listen().catch(() => {});

  return {
    signal: woken.signal,
    work: () => (status ? workIn(status) : shown.snapshot().own),
    noticed: () => (status && newestToShow(status)) as EntryId | undefined,
    onMachine: () => (status?.machine === undefined ? undefined : `on ${status.machine}`),
    [Symbol.dispose]() {
      left.abort();
    },
  };
}

function leaveWarning(stay: Stay, work: LeftWork, key: LeaveKey, sent: string) {
  if (!hasWork(work)) return undefined;
  if (!sent) return leaveQuestion(key, work, { canKeep: stay.kind === "hosted" });
  if (stay.present.kind !== "here" || !switchesIn(sent)) return undefined;
  const lost = slashCommandIn(sent) === "models" ? { jobs: work.jobs, schedules: [] } : work;
  return hasWork(lost) ? leaveQuestion(key, lost, { canKeep: false }) : undefined;
}

export function sendingAway(stay: Stay, draft: Draft, work: () => LeftWork) {
  const { sendAway } = stay;
  if (!sendAway) return undefined;
  return () => {
    const { before, after } = draft.input;
    if (stay.kind === "hosted" && hasWork(work())) sendAway.send({ draft: before + after });
    else sendAway.atPrompt();
  };
}

export async function nextInput(terminal: Terminal, stay: Stay, idle: Idle, gone?: AbortSignal) {
  const { draft } = idle;
  const picked = new AbortController();
  using _chosen = idle.work.onChoice((chosen) => picked.abort(new ChoseRow(chosen)));
  using watched = await watchConversation(stay, idle);
  const sendAway = sendingAway(stay, draft, watched.work);
  using _away = sendAway && terminal.onSendAway(sendAway);
  const signal = AbortSignal.any([...(gone ? [gone] : []), watched.signal, picked.signal]);
  const question = {
    draft,
    above: watched.onMachine,
    isExit: isExitLine,
    refusal: refusedLine,
    ...(idle.blocked && { end: { line: blockedLine(idle.blocked, "/blocked"), sends: "/blocked" } }),
    leaveWarning: (key: LeaveKey, sent: string) => leaveWarning(stay, watched.work(), key, sent),
  };
  try {
    const text = await terminal.askMessage(signal, question);
    return (text ? { kind: "sent", text } : { kind: "left" }) satisfies Next;
  } catch (error) {
    if (error instanceof ChoseRow) return { kind: "chosen", chosen: error.chosen } satisfies Next;
    if (error instanceof Compacted) return { kind: "compacted", outcome: error.outcome } satisfies Next;
    if (error instanceof Asked) return { kind: "asked" } satisfies Next;
    if (error instanceof Noted) return { kind: "noted" } satisfies Next;
    if (error instanceof Woken) return { kind: "woken", noticed: watched.noticed() } satisfies Next;
    if (error instanceof Interrupted) return { kind: "left" } satisfies Next;
    throw error;
  }
}
