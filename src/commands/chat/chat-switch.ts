import { join } from "node:path";
import { claimAgent } from "~/commands/run/claim.ts";
import { type Asked, chooseFromList, destinationOf, type Picked, STILL_WORKING } from "~/commands/sessions/one-list.ts";
import { broughtTask } from "~/commands/tasks/bring-here.ts";
import { followThinking, noteWhatCounts, showSettings } from "~/commands/settings/settings.ts";
import type { Present, Stay, Visit } from "~/commands/chat/stay.ts";
import { chooseSchedule } from "~/commands/schedules/schedule-picker.ts";
import { visitSchedule } from "~/commands/schedules/schedule-visit.ts";
import { carryOut } from "~/commands/tasks/task-actions.ts";
import { listedBy, showWorkList } from "~/commands/work/list.ts";
import { type Chosen, hasOwnWork, type Work } from "~/commands/work/work.ts";
import { visitFor } from "~/commands/tasks/task-visit.ts";
import { showMachines } from "~/commands/machines.ts";
import { showSandbox } from "~/commands/sandbox/sandbox.ts";
import { showMemory } from "~/commands/stored/memory.ts";
import { showTodos } from "~/commands/stored/todos.ts";
import { showUndo } from "~/commands/undo.ts";
import { showHistory } from "~/commands/sessions/history.ts";
import { showUsage } from "~/commands/sessions/usage.ts";
import { updateCommand } from "~/commands/updates/update.ts";
import { sayFailure } from "~/commands/say-failure.ts";
import type { RunOptions } from "~/commands/command-line/action.ts";
import { chatHelpPage } from "~/commands/command-line/help.ts";
import type { SlashCommand } from "~/commands/command-line/words.ts";
import type { App } from "~/app.ts";
import { createPalette } from "~/console/rendering/palette.ts";
import { chooseDefaultModel } from "~/models/choose-default.ts";
import { chooseThinking } from "~/models/choose-thinking.ts";
import { modelKey } from "~/config/settings.ts";
import { saveCurrentSession } from "~/sessions/current-session.ts";
import type { PlaceKind } from "~/sessions/place.ts";
import { listTasks } from "~/tasks/state.ts";

export type Chat = { app: App; stay: Stay; work: Work };

type SessionVisit = Extract<Visit, { kind: "session" }>;

const SLASH_COMMANDS = {
  help: async ({ app }) => {
    const columns = app.terminal.columns();
    const palette = createPalette(Number.isFinite(columns) ? process.env : { NO_COLOR: "1" });
    app.terminal.page(chatHelpPage({ columns, palette }));
  },
  todos: ({ app, stay }) => showTodos(app, stay.present.place),
  machines: async ({ app, stay }) => ((await showMachines(app)) ? reopenedForMachines(app, stay) : undefined),
  undo: ({ app, stay }) => showUndo(app, stay.present.place),
  memory: ({ app, stay }) => showMemory(app, stay.present.place),
  settings: async ({ app, stay }) =>
    noteWhatCounts(app, stay.model, await showSettings(app, stay.model, stay.present.place)),
  history: ({ app, stay }) => showHistory(app.terminal, stay),
  usage: ({ app, stay }) => showUsage(app, stay),
  update: ({ app }) => updateCommand(app),
  new: startNew,
  sessions: (chat) => chooseSession(chat),
  global: leaveFolder,
  models: chooseModels,
  cron: openSchedule,
  tasks: openTasks,
  b: openTasks,
} satisfies Record<Exclude<SlashCommand, "compact" | "exit" | "sandbox">, (chat: Chat) => Promise<Visit | void>>;

async function openTasks(chat: Chat) {
  await chat.work.read();
  return hasOwnWork(chat.work) ? showWorkList(chat.app, chat.work) : chooseSession(chat, "task");
}

export function runCommand(chat: Chat, command: keyof typeof SLASH_COMMANDS) {
  return reported(chat.app, async () => (await SLASH_COMMANDS[command](chat)) || undefined);
}

export function openSandbox({ app, stay }: Chat, atBlocked: boolean) {
  return reported(app, async () => void (await showSandbox(app, stay.present.place, { atBlocked })));
}

export function visitChosen({ app, stay, work }: Chat, chosen: Chosen) {
  return reported(app, async () => {
    if (chosen.target.kind === "all") return (await chooseSession({ app, stay, work }, "task")) || undefined;
    const tasks = await listTasks(work.tasks());
    const task = await carryOut(
      app,
      listedBy(work, () => tasks),
      chosen,
    );
    const open = join(stay.present.place.sessions, stay.present.sessionId);
    const isHosted = stay.present.kind === "hosted" && task?.kind === "open" && task.record.id === stay.present.task;
    const isHere = isHosted || (task?.record.session === open && task.record.end !== undefined);
    return task && !isHere ? visitFor(app, await broughtTask(app, task)) : undefined;
  });
}

export function sameSession({ claim, options, sessionId }: Extract<Present, { kind: "here" }>): SessionVisit {
  const session = { kind: "named", id: sessionId } as const;
  return { kind: "session", claim, options: { ...options, session }, shows: "nothing" };
}

export function reopenedForMachines(app: App, { present, seen }: Stay): SessionVisit | undefined {
  if (present.kind === "hosted") {
    app.terminal.note("This task sees new machines when it starts again");
    return undefined;
  }
  return { ...sameSession(present), seen };
}

async function reported(app: App, switching: () => Promise<Visit | undefined>) {
  try {
    return await switching();
  } catch (error) {
    sayFailure(app.terminal, error);
    return undefined;
  }
}

async function switchedTo(app: App, kind: PlaceKind, options: RunOptions): Promise<SessionVisit> {
  const claim = await claimAgent(app, kind, options.session, { measures: "turns" });
  return { kind: "session", claim, options, shows: "conversation" };
}

function startNew({ app, stay }: Chat) {
  const { place, options } = stay.present;
  return switchedTo(app, place.kind, { ...options, session: { kind: "new" } });
}

async function chooseSession({ app, stay }: Chat, startsAt: Asked["startsAt"] = "current") {
  const { place, options, sessionId } = stay.present;
  const chosen = await chooseFromList(app, { place, openId: sessionId, startsAt });
  if (!chosen || isOpenHere(stay, chosen)) return undefined;
  const destination = await destinationOf(app, place, chosen, { openId: sessionId, takesDraft: true });
  if (destination.kind === "visit") return destination.visit;
  if (destination.kind === "held") return app.terminal.note(STILL_WORKING);
  const { id, draft } = destination;
  if (id === sessionId) return saveCurrentSession(place.sessions, id);
  const visit = await switchedTo(app, place.kind, { ...options, session: { kind: "named", id } });
  const kept = draft ? { draft: { text: draft, isRunning: false } } : {};
  return { ...visit, ...kept, onArrival: () => saveCurrentSession(place.sessions, id) };
}

function isOpenHere({ present }: Stay, chosen: Picked) {
  return present.kind === "hosted" && chosen.kind === "task" && chosen.choice.record.id === present.task;
}

function leaveFolder({ app, stay }: Chat) {
  const { place, options } = stay.present;
  const kind = place.kind === "global" ? "folder" : "global";
  return switchedTo(app, kind, { ...options, place: kind, session: { kind: "current" } });
}

async function chooseModels({ app, stay: { present, model, seen } }: Chat) {
  const chosen = await chooseDefaultModel(app);
  if (!chosen) return undefined;
  await chooseThinking(app, chosen);
  if (present.kind === "hosted") return app.terminal.note("This task keeps its model");
  if (modelKey(chosen) === modelKey(model)) return followThinking(app, chosen, model);
  const again = sameSession(present);
  return { ...again, options: { ...again.options, requestedModel: undefined }, seen };
}

async function openSchedule({ app, stay: { present, conversation } }: Chat) {
  const { place, sessionId } = present;
  const stopsOnLeaving = present.kind === "here";
  const chosen = await chooseSchedule(app, { sessionId, sessions: place.sessions, conversation, stopsOnLeaving });
  const isHere = chosen?.session === join(place.sessions, sessionId);
  return chosen && !isHere ? visitSchedule(app, chosen) : undefined;
}
