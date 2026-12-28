import { join } from "node:path";
import type { App } from "~/app.ts";
import { openChat } from "~/commands/chat/chat.ts";
import type { Action } from "~/commands/command-line/action.ts";
import { STILL_WORKING } from "~/commands/sessions/one-list.ts";
import { answersFromHost, bringHere } from "~/commands/tasks/bring-here.ts";
import { visitFor } from "~/commands/tasks/task-visit.ts";
import { clean } from "~/console/rendering/clean.ts";
import { cut } from "~/console/rendering/cut.ts";
import { oneLine } from "~/console/rendering/one-line.ts";
import { describePlace } from "~/sessions/place.ts";
import { isSessionRunning } from "~/sessions/session-lock.ts";
import { sessionName } from "~/sessions/session-name.ts";
import { Interrupted } from "~/support/interrupt.ts";
import { summarizeSession } from "~/sessions/session-summary.ts";
import { currentTab } from "~/sessions/tab.ts";
import { tabSessions } from "~/sessions/tab-sessions.ts";

const LONGEST_TITLE = 40;

type Asked = Extract<Action, { kind: "prompt" | "chat" | "shell" }>;

async function workingElsewhere(app: App, { place: kind, session }: Asked) {
  const tab = session.kind === "current" && app.terminal.opensScreens ? currentTab() : undefined;
  if (!tab) return undefined;
  const place = await describePlace(kind, process.cwd(), app.home);
  const { mine } = tabSessions(place.sessions, tab);
  if (mine === undefined) return undefined;
  const path = join(place.sessions, mine);
  return isSessionRunning(path) && (await answersFromHost(app, path)) ? path : undefined;
}

function openingOf(action: Asked) {
  switch (action.kind) {
    case "shell":
      return { command: action.command };
    case "prompt":
      return { prompt: action.prompt };
    case "chat":
      return { prompt: action.prompt, command: action.command };
    default:
      return action satisfies never;
  }
}

async function chooseOrNothing(app: App, question: string) {
  try {
    return await app.terminal.choose(question, [
      { value: "here", label: "Open it here" },
      { value: "new", label: "Start a new session" },
    ]);
  } catch (error) {
    if (error instanceof Interrupted) return undefined;
    throw error;
  }
}

export async function choiceWhenBusy<Chosen extends Asked>(app: App, action: Chosen): Promise<Chosen | undefined> {
  const path = await workingElsewhere(app, action);
  if (path === undefined) return action;
  const title = sessionName(path) ?? summarizeSession(path)?.title ?? "This session";
  const question = `"${cut(oneLine(clean(title)), LONGEST_TITLE)}" is working in another tab`;
  const choice = await chooseOrNothing(app, question);
  if (choice === undefined) return undefined;
  if (choice === "new") return { ...action, session: { kind: "new" } };
  const brought = await bringHere(app, path);
  if (brought.kind === "held") return void app.terminal.note(STILL_WORKING);
  if (brought.kind === "free") return action;
  await openChat(app, await visitFor(app, { kind: "open", record: brought.record }), openingOf(action));
  return undefined;
}
