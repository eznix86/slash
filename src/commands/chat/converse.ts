import type { EntryId } from "~/agent/conversation.ts";
import { countSchedules, ticking } from "~/agent/schedules/status.ts";
import { reportOfRan } from "~/agent/shell/ran.ts";
import { clockTime } from "~/agent/schedules/when.ts";
import { followTranscript, newestEntry } from "~/agent/transcript/follow.ts";
import { withCard } from "~/commands/run/with-card.ts";
import { answerAtPrompt } from "~/commands/run/follow-questions.ts";
import { type AnswerOptions, answerInTerminal } from "~/commands/run/answer-in-terminal.ts";
import { goneOf, timerOf } from "~/commands/run/opened.ts";
import { type Next, nextInput, sendingAway } from "~/commands/chat/idle-prompt.ts";
import { runInForeground } from "~/commands/run/foreground-command.ts";
import { backgroundCommand } from "~/commands/tasks/background.ts";
import { type Chat, openSandbox, reopenedForMachines, runCommand, visitChosen } from "~/commands/chat/chat-switch.ts";
import { blockedLine, type Stopped } from "~/console/blocked-line.ts";
import { watchFirstMachine } from "~/commands/chat/first-machine.ts";
import { createWork } from "~/commands/work/work.ts";
import { compactNow } from "~/commands/compaction/compact.ts";
import { showCompaction } from "~/commands/compaction/compaction-line.ts";
import { type IdleCompaction, idleCompaction } from "~/commands/compaction/idle-compaction.ts";
import type { Action } from "~/commands/command-line/action.ts";
import type { Printed } from "~/commands/sessions/history.ts";
import { workIn } from "~/commands/chat/leaving.ts";
import { sayUndoCoverage } from "~/commands/undo.ts";
import type { Present, Stay, Turn, Visit } from "~/commands/chat/stay.ts";
import { settingInChat } from "~/commands/settings/settings.ts";
import { type TypedLine, typedLine } from "~/commands/command-line/words.ts";
import type { App } from "~/app.ts";
import type { Terminal } from "~/console/terminal.ts";
import { emptyInput } from "~/console/prompts/input.ts";
import { Departed, describeFailure } from "~/support/interrupt.ts";
import { shellLineIn } from "~/support/user-command.ts";
import type { Draft as InputDraft } from "~/console/prompts/message.ts";

export type Opening = Pick<Extract<Action, { kind: "chat" }>, "prompt" | "command">;

type Pending = Turn & Pick<AnswerOptions, "replay">;

type Step =
  | { kind: "ask" }
  | { kind: "turn"; turn: Pending; noticed?: EntryId }
  | { kind: "visit"; visit: Visit }
  | { kind: "left" };

type Talk = Chat & {
  draft: InputDraft;
  compaction: IdleCompaction;
  blocked?: Stopped;
  isFirstMachineDue: Awaited<ReturnType<typeof watchFirstMachine>>;
};

const CHAT_UNDO = "/undo";

const ASK = { kind: "ask" } satisfies Step;
const LEFT = { kind: "left" } satisfies Step;

export async function converse(app: App, stay: Stay, opening: Opening, printed: Printed): Promise<Visit | undefined> {
  const { prompt, command } = opening;
  const { terminal } = app;
  const draft = { input: emptyInput };
  const compaction = idleCompaction({
    conversation: stay.conversation,
    clock: app.clock,
    draft: () => draft.input.before + draft.input.after,
  });
  const { present } = stay;
  using work = createWork(app, {
    conversation: stay.conversation,
    place: present.place,
    task: present.kind === "hosted" ? present.task : undefined,
    keepsOnLeaving: present.kind === "hosted",
  });
  using _bar = work.show();
  stay.seen = printed.seen ?? (await newestEntry(stay.conversation));
  await startSchedules(app, stay);
  const isFirstMachineDue = await watchFirstMachine(app.home);
  const talk: Talk = { app, stay, work, draft, compaction, isFirstMachineDue };
  const sends = command === undefined && prompt !== undefined;
  const first = { ...stay.arrival, ...(printed.replay && { replay: printed.replay }) };
  let step: Step = {
    kind: "turn",
    turn: sends ? { ...first, prompt, beforePrompt: () => terminal.showSent(prompt) } : first,
  };
  let typed = command === undefined ? undefined : `!${command}`;

  async function input(): Promise<Next> {
    if (typed === undefined) {
      const idle = { seen: stay.seen, draft, compaction, work, blocked: talk.blocked };
      return nextInput(terminal, stay, idle, goneOf(stay));
    }
    const text = typed;
    typed = undefined;
    terminal.showSent(text);
    return { kind: "sent", text };
  }

  for (;;) {
    switch (step.kind) {
      case "turn":
        step = await runTurn(talk, step.turn, step.noticed);
        break;
      case "ask":
        step = await act(talk, await input());
        break;
      case "visit":
        return step.visit;
      case "left":
        return void stay.leftFinished?.();
      default:
        step satisfies never;
    }
  }
}

async function runTurn(talk: Talk, turn: Pending, noticed: EntryId | undefined): Promise<Step> {
  if (!turn.unfinished && turn.prompt === undefined) return ASK;
  const { app, stay, draft } = talk;
  const { before, after } = draft.input;
  const shown = { shownThrough: seeThrough(stay), isDrafting: before + after !== "" };
  talk.blocked = await takeTurn(app, stay, { replay: sinceSeen(stay), ...turn, ...shown });
  seeThrough(stay)(noticed);
  const reopened = (await talk.isFirstMachineDue(stay.conversation)) && reopenedForMachines(app, stay);
  if (!reopened) return ASK;
  const text = draft.input.before + draft.input.after;
  return { kind: "visit", visit: { ...reopened, ...(text && { draft: { text, isRunning: false } }) } };
}

async function act(talk: Talk, next: Next): Promise<Step> {
  const { app, stay, draft } = talk;
  const { terminal } = app;
  const { blocked } = talk;
  if (next.kind !== "asked") talk.blocked = undefined;
  const isShownByPrompt = next.kind === "sent" || next.kind === "left" || next.kind === "asked";
  if (blocked && !isShownByPrompt) terminal.showNotice([blockedLine(blocked, "/blocked")]);
  switch (next.kind) {
    case "left":
      return LEFT;
    case "compacted":
      showCompaction(terminal, next.outcome);
      return ASK;
    case "asked":
      return (await answerAskedAtPrompt(terminal, stay, draft)) === "left" ? LEFT : ASK;
    case "woken":
      return { kind: "turn", turn: { unfinished: "woken" }, noticed: next.noticed };
    case "chosen":
      return stepTo(await visitChosen(talk, next.chosen));
    case "noted":
      await showNoted(terminal, stay);
      return ASK;
    case "sent":
      draft.input = emptyInput;
      return send(talk, typedLine(next.text));
    default:
      return next satisfies never;
  }
}

async function send(talk: Talk, typed: TypedLine): Promise<Step> {
  const { app, stay } = talk;
  switch (typed.kind) {
    case "shell":
      return { kind: "turn", turn: await runTyped(app, stay, typed.line) };
    case "background":
      await startInBackground(app, stay.present, typed.prompt);
      return ASK;
    case "setting":
      await settingInChat(app, typed.setting, stay.model);
      return ASK;
    case "compact":
      await compactInChat(app.terminal, stay, typed.instructions);
      return ASK;
    case "command":
      return stepTo(await runCommand(talk, typed.command));
    case "sandbox":
      return stepTo(await openSandbox(talk, typed.atBlocked));
    case "prompt":
      return { kind: "turn", turn: { prompt: typed.prompt } };
    default:
      return typed satisfies never;
  }
}

const stepTo = (visit: Visit | undefined): Step => (visit ? { kind: "visit", visit } : ASK);

const seeThrough = (stay: Stay) => (entry: EntryId | undefined) => {
  if (entry !== undefined && (stay.seen === undefined || entry > stay.seen)) stay.seen = entry;
};

async function showNoted(terminal: Terminal, stay: Stay) {
  const { conversation } = stay;
  const following = { conversation, terminal, replay: sinceSeen(stay), shownThrough: seeThrough(stay) };
  await followTranscript(following, async () => {});
}

const sinceSeen = ({ seen }: Stay) => (seen === undefined ? undefined : ({ kind: "since", entry: seen } as const));

async function compactInChat(terminal: Terminal, { conversation }: Stay, instructions: string | undefined) {
  try {
    await compactNow(terminal, conversation, instructions);
  } catch (error) {
    terminal.fail(describeFailure(error));
  }
}

async function answerAskedAtPrompt(terminal: Terminal, stay: Stay, { input }: InputDraft) {
  const work = workIn(await stay.conversation.status());
  const sendAway = sendingAway(stay, { input }, () => work);
  return answerAtPrompt(terminal, stay.conversation, { from: askedFrom(stay), gone: goneOf(stay), sendAway });
}

async function runTyped({ terminal }: App, { conversation }: Stay, line: string): Promise<Turn> {
  if (!line) {
    terminal.note("Type a command after !, as !ls");
    return {};
  }
  try {
    const ran = await runInForeground(terminal, line);
    terminal.showRan(ran, "line");
    if (ran.end.kind !== "stopped") return { prompt: reportOfRan(ran), ran };
    await conversation.submit({ text: reportOfRan(ran), delivery: "record", ran });
  } catch (error) {
    terminal.fail(describeFailure(error));
  }
  return {};
}

async function startSchedules({ terminal, clock }: App, { conversation, schedules }: Stay) {
  try {
    await conversation.startSchedules();
    const active = ticking((await conversation.status()).schedules);
    if (schedules === "silent" || active.length === 0) return;
    const next = clockTime(Math.min(...active.map((schedule) => schedule.next)), clock.now());
    terminal.intro(`${countSchedules(active.length)} active · next ${next}`);
  } catch (error) {
    terminal.fail(describeFailure(error));
  }
}

type TurnOptions = Turn & Pick<AnswerOptions, "shownThrough" | "isDrafting">;

const askedFrom = ({ present }: Stay) => (present.kind === "hosted" ? `task ${present.task}` : undefined);

async function takeTurn({ terminal, clock, alert }: App, stay: Stay, turn: TurnOptions) {
  const started = terminal.startMeter();
  try {
    using _cursor = terminal.hideCursor();
    const options = { ...turn, typeAhead: "kept" as const, askedFrom: askedFrom(stay), clock, alert };
    const commands = { undo: CHAT_UNDO, blocked: "/blocked" };
    const figures = await withCard(stay, terminal, commands, () => answerInTerminal(stay, terminal, options));
    const meter = { since: started, timedBy: timerOf(stay) };
    terminal.measurements({ ...figures, model: stay.model.modelId }, meter, CHAT_UNDO);
    await sayUndoCoverage(terminal, stay.present.place);
    const { blocked, notRun } = figures;
    return blocked ? { blocked, notRun } : undefined;
  } catch (error) {
    if (error instanceof Departed || goneOf(stay)?.aborted) throw error;
    terminal.fail(describeFailure(error));
  }
  return undefined;
}

async function startInBackground(app: App, { place, options }: Present, prompt: string) {
  const { requestedModel } = options;
  if (shellLineIn(prompt) !== undefined) return app.terminal.fail("/b cannot run a ! command");
  try {
    await backgroundCommand(app, { kind: "background", prompt, place: place.kind, requestedModel });
  } catch (error) {
    app.terminal.fail(describeFailure(error));
  }
}
