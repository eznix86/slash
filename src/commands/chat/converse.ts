import type { EntryId } from "~/agent/conversation.ts";
import { countSchedules, ticking } from "~/agent/schedules/status.ts";
import { reportOfRan } from "~/agent/shell/ran.ts";
import { clockTime } from "~/agent/schedules/when.ts";
import { followTranscript, newestEntry } from "~/agent/transcript/follow.ts";
import { answerAtPrompt } from "~/commands/run/follow-questions.ts";
import { type AnswerOptions, answerInTerminal } from "~/commands/run/answer-in-terminal.ts";
import { goneOf } from "~/commands/run/opened.ts";
import { type Next, nextInput, sendingAway } from "~/commands/chat/idle-prompt.ts";
import { runInForeground } from "~/commands/run/foreground-command.ts";
import { backgroundCommand } from "~/commands/tasks/background.ts";
import { reopenedForMachines, switchFor, visitChosen } from "~/commands/chat/chat-switch.ts";
import { watchFirstMachine } from "~/commands/chat/first-machine.ts";
import { createWork } from "~/commands/work/work.ts";
import { compactNow } from "~/commands/compaction/compact.ts";
import { showCompaction } from "~/commands/compaction/compaction-line.ts";
import { idleCompaction } from "~/commands/compaction/idle-compaction.ts";
import type { Action } from "~/commands/command-line/action.ts";
import { type Printed, showHistory } from "~/commands/sessions/history.ts";
import { workIn } from "~/commands/chat/leaving.ts";
import { sayUndoCoverage } from "~/commands/undo.ts";
import { updateInChat } from "~/commands/updates/update.ts";
import type { Present, Stay, Turn, Visit } from "~/commands/chat/stay.ts";
import { settingInChat } from "~/commands/settings/settings.ts";
import { backgroundPromptIn, chatWordIn, compactionIn, settingLineIn } from "~/commands/command-line/words.ts";
import type { App } from "~/app.ts";
import type { Terminal } from "~/console/terminal.ts";
import { emptyInput } from "~/console/prompts/input.ts";
import { Departed, describeFailure } from "~/support/interrupt.ts";
import { shellLineIn } from "~/support/user-command.ts";
import type { Draft as InputDraft } from "~/console/prompts/message.ts";

export type Opening = Pick<Extract<Action, { kind: "chat" }>, "prompt" | "command">;

export async function converse(app: App, stay: Stay, opening: Opening, printed: Printed): Promise<Visit | undefined> {
  const { prompt, command } = opening;
  const { terminal } = app;
  const draft = { input: emptyInput };
  const compaction = idleCompaction({
    conversation: stay.conversation,
    clock: app.clock,
    draft: () => draft.input.before + draft.input.after,
  });
  let typed: string | undefined;
  let turn: Turn & Pick<AnswerOptions, "replay"> = {
    ...stay.arrival,
    ...(printed.replay && { replay: printed.replay }),
  };
  if (command !== undefined) typed = `!${command}`;
  else if (prompt !== undefined) turn = { ...turn, prompt, beforePrompt: () => terminal.showSent(prompt) };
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
  let noticed: EntryId | undefined;
  const sawThrough = (entry: EntryId | undefined) => {
    if (entry !== undefined && (stay.seen === undefined || entry > stay.seen)) stay.seen = entry;
  };
  for (;;) {
    if (turn.unfinished || turn.prompt !== undefined) {
      const { before, after } = draft.input;
      const shown = { shownThrough: sawThrough, isDrafting: before + after !== "" };
      await takeTurn(app, stay, { replay: sinceSeen(stay), ...turn, ...shown });
      sawThrough(noticed);
      const reopened = (await isFirstMachineDue(stay.conversation)) && reopenedForMachines(app, stay);
      const text = draft.input.before + draft.input.after;
      if (reopened) return { ...reopened, ...(text && { draft: { text, isRunning: false } }) };
    }
    if (typed !== undefined) terminal.showSent(typed);
    const next: Next =
      typed !== undefined
        ? { kind: "sent", text: typed }
        : await nextInput(terminal, stay, { seen: stay.seen, draft, compaction, work }, goneOf(stay));
    typed = undefined;
    noticed = next.kind === "woken" ? next.noticed : undefined;
    turn = {};
    switch (next.kind) {
      case "left":
        return void stay.leftFinished?.();
      case "compacted":
        showCompaction(terminal, next.outcome);
        break;
      case "asked":
        if ((await answerAskedAtPrompt(terminal, stay, draft)) === "left") return void stay.leftFinished?.();
        break;
      case "woken":
        turn = { unfinished: "woken" };
        break;
      case "chosen": {
        const visit = await visitChosen(app, next.chosen, stay, work);
        if (visit) return visit;
        break;
      }
      case "noted": {
        const replay = sinceSeen(stay);
        const following = { conversation: stay.conversation, terminal, replay, shownThrough: sawThrough };
        await followTranscript(following, async () => {});
        break;
      }
      case "sent": {
        draft.input = emptyInput;
        const line = shellLineIn(next.text);
        if (line !== undefined) {
          turn = await runTyped(app, stay, line);
          break;
        }
        const background = backgroundPromptIn(next.text);
        const word = chatWordIn(next.text);
        const setting = settingLineIn(next.text);
        const asked = compactionIn(next.text);
        if (background !== undefined) await startInBackground(app, stay.present, background);
        else if (setting) await settingInChat(app, setting, stay.model);
        else if (asked) await compactInChat(terminal, stay, asked.instructions);
        else if (word === "history") await showHistory(terminal, stay);
        else if (word === "update") await updateInChat(app);
        else if (!word || word === "compact") turn = { prompt: next.text };
        else {
          const visit = await switchFor(app, word, stay, work);
          if (visit) return visit;
        }
        break;
      }
      default:
        next satisfies never;
    }
  }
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

async function takeTurn({ terminal, clock }: App, stay: Stay, turn: TurnOptions) {
  const started = terminal.startMeter();
  try {
    using _cursor = terminal.hideCursor();
    const options = { ...turn, typeAhead: "kept" as const, askedFrom: askedFrom(stay), clock };
    const figures = await answerInTerminal(stay, terminal, options);
    terminal.measurements({ ...figures, model: stay.model.modelId }, started);
    await sayUndoCoverage(terminal, stay.present.place);
  } catch (error) {
    if (error instanceof Departed || goneOf(stay)?.aborted) throw error;
    terminal.fail(describeFailure(error));
  }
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
