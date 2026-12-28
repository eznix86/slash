import { type Claim, claimAgent } from "~/commands/run/claim.ts";
import type { Action } from "~/commands/command-line/action.ts";
import { recordArrival, showArrival } from "~/commands/sessions/history.ts";
import { hasWork, leftBehind, NO_WORK, workIn } from "~/commands/chat/leaving.ts";
import { openTask } from "~/commands/tasks/open-task.ts";
import { checkInBackground } from "~/commands/updates/background-check.ts";
import type { Stay, Turn, Visit } from "~/commands/chat/stay.ts";
import type { App } from "~/app.ts";
import { COMMAND_NAME } from "~/config/name.ts";
import { modelKey } from "~/config/settings.ts";
import type { Terminal } from "~/console/terminal.ts";
import { sameSession } from "~/commands/chat/chat-switch.ts";
import { sayFailure } from "~/commands/say-failure.ts";
import type { Draft } from "~/tasks/protocol.ts";
import { converse, type Opening } from "~/commands/chat/converse.ts";
import { keepRunningProgram } from "~/updates/programs.ts";
import { currentTab } from "~/sessions/tab.ts";
import { giveToTab } from "~/sessions/tab-sessions.ts";

export async function chatCommand(app: App, action: Extract<Action, { kind: "chat" }>) {
  if (app.terminal.isInteractive && app.terminal.isPlain) {
    throw new Error(`TERM=dumb shows no chat. Type ${COMMAND_NAME} <prompt>: it goes on in the same conversation.`);
  }
  if (!app.terminal.isInteractive) {
    throw new Error(`${COMMAND_NAME} -i needs a terminal for both the keyboard and stderr`);
  }
  const claim = await claimAgent(app, action.place, action.session, {
    measures: "turns",
    offersWaysOut: true,
    asksJudge: true,
  });
  const once = action.session.kind === "named";
  await openChat(app, { kind: "session", claim, options: action, shows: "conversation", once }, action);
}

async function keepInTab({ place, sessionId }: Stay["present"]) {
  const tab = currentTab();
  if (tab) await giveToTab(place.sessions, tab, sessionId);
}

type Return = { visit: Visit; folder: string };

export async function openChat(app: App, first: Visit, opening: Opening = {}) {
  let unsent = opening;
  const { terminal } = app;
  let visit = first;
  let back: Return | undefined;
  let stay: Stay | undefined;
  let held: Claim | undefined;
  let keyboard: Disposable | undefined;
  if (app.program) keepRunningProgram(app.program, app.home.directory, app.program.version);
  await using _updates = checkInBackground(app);

  try {
    for (;;) {
      let arrived: Stay;
      try {
        terminal.arriving();
        arrived = await arrive(app, visit);
      } catch (error) {
        visit = await goBack(app, { visit, back, held, error });
        back = undefined;
        continue;
      }
      if (back?.visit.kind === "back" && back.visit.stay.conversation !== arrived.conversation) {
        await leave(terminal, back.visit.stay);
      }
      stay = arrived;
      back = undefined;
      if (visit.kind === "session") visit.onArrival?.();
      if (visit.kind !== "session" || !visit.once) await keepInTab(stay.present);
      const claim = claimOf(stay);
      if (claim !== held) {
        await held?.[Symbol.asyncDispose]();
        held = claim;
      }
      keyboard ??= terminal.holdKeyboard();
      const isPrinted = visit.kind === "task" || (visit.kind === "session" && visit.shows === "conversation");
      await recordArrival(terminal, stay, { isPrinted });
      const printed = isPrinted ? await showArrival(terminal, stay) : { seen: stay.seen };
      if (stay.draft) restoreDraft(terminal, stay.draft);
      const next = await converse(app, stay, unsent, printed);
      if (!next) return;
      back = { visit: wayBack(stay), folder: stay.present.place.cwd };
      if (claim) await leave(terminal, stay, { keepsSchedules: next.kind === "session" && next.claim === claim });
      stay = undefined;
      visit = next;
      unsent = {};
    }
  } finally {
    terminal.closeViews();
    keyboard?.[Symbol.dispose]();
    await leave(terminal, stay, { isLastOne: true });
    if (back?.visit.kind === "back") await leave(terminal, back.visit.stay);
    if (visit.kind === "session" && visit.claim !== held) await visit.claim[Symbol.asyncDispose]();
    await held?.[Symbol.asyncDispose]();
  }
}

async function leave(terminal: Terminal, left: Stay | undefined, { isLastOne = false, keepsSchedules = false } = {}) {
  if (!left) return;
  if (isLastOne || left.present.kind === "here") {
    const work = await left.conversation
      .status()
      .then(workIn)
      .catch(() => NO_WORK);
    const paused = keepsSchedules ? [] : work.schedules;
    const stopped = await left.conversation.stopJobs("leave").catch(() => []);
    if (paused.length > 0) await left.conversation.pauseSchedules().catch(() => {});
    const behind = { jobs: stopped, schedules: paused };
    if (hasWork(behind)) terminal.note(leftBehind(behind.jobs, behind.schedules));
  }
  await left.conversation[Symbol.asyncDispose]();
}

function restoreDraft(terminal: Terminal, { text, isRunning }: Draft) {
  if (isRunning) terminal.restoreDraft(text);
  else terminal.giveBack(text);
}

async function arrive(app: App, visit: Visit): Promise<Stay> {
  switch (visit.kind) {
    case "back":
      return visit.stay;
    case "task":
      return openTask(app, visit.record);
    case "session": {
      const { claim, options, model, shows, seen, draft, leftFinished } = visit;
      const asked = model ? { ...options, requestedModel: modelKey(model) } : options;
      const opened = await claim.open(asked, { announce: shows !== "nothing" });
      const present = { kind: "here", claim, place: claim.place, options, sessionId: claim.session.id } as const;
      const arrival: Turn = { unfinished: opened.conversation.hasUnfinishedRun ? "resume" : undefined };
      const schedules = shows === "nothing" ? "silent" : "announced";
      return { ...opened, present, arrival, seen, draft, leftFinished, schedules };
    }
  }
}

function claimOf({ present }: Stay) {
  return present.kind === "here" ? present.claim : undefined;
}

function wayBack(stay: Stay): Visit {
  const { present } = stay;
  if (present.kind === "hosted") return { kind: "back", stay: { ...stay, arrival: {}, schedules: "silent" } };
  const { model, leftFinished, seen } = stay;
  return { ...sameSession(present), model, seen, leftFinished };
}

type Setback = { visit: Visit; back: Return | undefined; held: Claim | undefined; error: unknown };

async function goBack(app: App, { visit, back, held, error }: Setback) {
  if (!back) throw error;
  if (visit.kind === "session" && visit.claim !== held) await visit.claim[Symbol.asyncDispose]();
  sayFailure(app.terminal, error);
  process.chdir(back.folder);
  return back.visit;
}
