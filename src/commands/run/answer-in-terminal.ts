import type { Conversation, EntryId, RunFailure } from "~/agent/conversation.ts";
import type { App } from "~/app.ts";
import { createBeside } from "~/agent/shell/beside.ts";
import { keptRecorded, recordRan } from "~/agent/shell/ran.ts";
import type { Following, Replay } from "~/agent/transcript/follow.ts";
import { answer, finishUnfinishedRun, joinRun } from "~/agent/run.ts";
import { followQuestions } from "~/commands/run/follow-questions.ts";
import { createStopPress } from "~/commands/run/stop-press.ts";
import { timedRun } from "~/commands/run/run-alert.ts";
import { hintThatItGoesOn } from "~/commands/run/stay-hint.ts";
import { compactingWhenAsked } from "~/commands/compaction/steered-compaction.ts";
import { isExitLine, isOwnLine, steeredCompaction } from "~/commands/command-line/words.ts";
import type { TypeAhead } from "~/console/prompts/keyboard.ts";
import type { Terminal } from "~/console/terminal.ts";
import { abortOnCtrlC, Departed, type Interrupt, Interrupted, pressCtrlC } from "~/support/interrupt.ts";
import type { Clock } from "~/support/clock.ts";
import { asTyped, type Ran } from "~/support/user-command.ts";
import { goneOf, type Opened } from "~/commands/run/opened.ts";

const HELD_HERE = "Ctrl+B waits until your command has ended";
const NOT_LEFT = "/exit was not sent to the model. Ctrl+C stops the run.";

export type Unfinished = "resume" | "join" | "woken";

export type AnswerOptions = {
  unfinished?: Unfinished;
  prompt?: string;
  ran?: Ran;
  typeAhead: TypeAhead;
  beforePrompt?: () => void;
  isDrafting?: boolean;
  replay?: Replay;
  shownThrough?: (entry: EntryId) => void;
  waitsForJobs?: boolean;
  askedFrom?: string;
  clock: Clock;
  alert: App["alert"];
};

export async function answerInTerminal(opened: Opened, terminal: Terminal, options: AnswerOptions) {
  const { unfinished, prompt, ran, typeAhead, beforePrompt, isDrafting, replay, shownThrough } = options;
  const lost = (command: string) => terminal.notSent([command]);
  await using recorded = keptRecorded(opened.conversation, ran, lost);
  const tracked = { ...opened, conversation: recorded.conversation };
  const { conversation, away, isSubmitted } = sending(tracked, terminal, prompt, ran);
  const beside = createBeside(terminal);
  const steered = compactingWhenAsked(keptBack(terminal, unfinished), conversation);
  const waits = options.waitsForJobs ? { canBeSentAway: away !== undefined } : undefined;
  let isAway = false;
  using _away =
    away &&
    terminal.onSendAway((draft) => {
      if (beside.count() > 0 || (ran && !isSubmitted())) return terminal.notice(HELD_HERE);
      isAway = true;
      away(draft);
    });
  using _hint = opened.kind === "hosted" ? hintThatItGoesOn(terminal, options.clock) : undefined;
  await conversation.markFigures();
  terminal.countRun();
  using _keys = terminal.watchKeys(typeAhead, isDrafting);
  await using interrupt = abortOnCtrlC(async () => {
    terminal.interrupt();
    const stopped = beside.stop();
    await conversation.abort();
    await stopped;
    if (waits) await conversation.stopJobs("user");
  });
  using presses = createStopPress({ conversation, terminal, clock: options.clock, stop: () => pressCtrlC(0) });
  using _presses = terminal.onStopPress(presses.press);
  const stop = () => pressCtrlC(process.pid);
  using _asked = followQuestions(conversation, terminal, { from: options.askedFrom, stop });
  let unshown = replay;
  let shownLast: EntryId | undefined;
  function sawThrough(entry: EntryId) {
    shownLast = entry;
    unshown = { kind: "since", entry };
    shownThrough?.(entry);
  }
  const following = { conversation, terminal: steered.terminal, replay, shownThrough: sawThrough, beside };
  const alertIfLong = timedRun({ conversation, terminal, clock: options.clock, alert: options.alert });
  let ending: "finished" | "failed" | undefined;

  try {
    let leftUnfinished: RunFailure | undefined;
    if (unfinished) {
      try {
        leftUnfinished = await finishEarlier(unfinished, following, interrupt);
      } catch (error) {
        returnUnsent(terminal, prompt, ran);
        throw error;
      }
    }
    if (prompt !== undefined) {
      await terminal.applyThinking();
      beforePrompt?.();
      await answer({ ...following, replay: unshown, ownPrompt: prompt, ran, waits }, interrupt);
    }
    if (prompt !== undefined || !leftUnfinished) ending = "finished";
    else if (leftUnfinished.reason !== "aborted") ending = "failed";
    if (!leftUnfinished || prompt !== undefined) await steered.shown();
    return await conversation.figures();
  } catch (error) {
    if (!(error instanceof Interrupted || error instanceof Departed)) ending = await endingOfFailed(conversation);
    throw error;
  } finally {
    await beside.allEnded();
    for (const late of beside.take()) await recordRan(conversation, late, lost);
    terminal.standBy(undefined);
    const isHere = !isAway && !goneOf(opened)?.aborted;
    if (waits && isHere) await conversation.stopJobs("end").catch(() => {});
    if (ending && isHere) {
      if (!ran) await alertIfLong(ending, prompt);
      if (opened.kind === "hosted" && shownLast !== undefined) await opened.sawEnd(shownLast);
    }
  }
}

async function endingOfFailed(conversation: Conversation) {
  const failure = await conversation.runFailure().catch(() => undefined);
  return failure?.reason === "aborted" ? undefined : ("failed" as const);
}

function returnUnsent(terminal: Terminal, prompt: string | undefined, ran: Ran | undefined) {
  if (!ran && prompt !== undefined) terminal.giveBack(prompt);
}

function keptBack(terminal: Terminal, unfinished: Unfinished | undefined): Terminal {
  return {
    ...terminal,
    openSteering: (send, sendNow) =>
      terminal.openSteering((text, mode) => {
        if (isExitLine(text)) return terminal.note(NOT_LEFT);
        const line = `/${text}`;
        if (unfinished !== "woken" || !isOwnLine(line) || steeredCompaction(text)) return send(text, mode);
        terminal.giveBack(line);
        terminal.note(`${line} waits at the prompt, it was not sent to the model`);
      }, sendNow),
  };
}

async function finishEarlier(unfinished: Unfinished, following: Following, interrupt: Interrupt) {
  switch (unfinished) {
    case "resume":
      return finishUnfinishedRun(following, interrupt);
    case "join":
    case "woken":
      await joinRun(following, interrupt);
      return undefined;
    default:
      return unfinished satisfies never;
  }
}

function sending(opened: Opened, terminal: Terminal, prompt: string | undefined, ran: Ran | undefined) {
  const { conversation, sendAway } = opened;
  const gone = goneOf(opened);
  if (!sendAway) return { conversation, away: undefined, isSubmitted: () => true };
  let isSubmitted = false;
  let isAway = false;
  const submitting: Conversation = {
    ...conversation,
    async submit(message) {
      if (message.delivery === "prompt") isSubmitted = true;
      try {
        return await conversation.submit(message);
      } catch (error) {
        if (gone?.aborted && !isAway) terminal.notSent([message.ran ? asTyped(message.ran.command) : message.text]);
        throw error;
      }
    },
  };
  const away = (draft: string) => {
    isAway = true;
    sendAway.send({ draft, pending: isSubmitted || ran ? undefined : prompt });
  };
  return { conversation: submitting, away, isSubmitted: () => isSubmitted };
}
