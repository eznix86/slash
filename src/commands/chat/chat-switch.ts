import { join } from "node:path";
import { claimAgent } from "~/commands/run/claim.ts";
import { askSession } from "~/commands/sessions/session-list.ts";
import { followThinking, noteWhatCounts, showSettings } from "~/commands/settings/settings.ts";
import type { Stay, Visit } from "~/commands/chat/stay.ts";
import { chooseSchedule } from "~/commands/schedules/schedule-picker.ts";
import { visitSchedule } from "~/commands/schedules/schedule-visit.ts";
import { carryOut } from "~/commands/tasks/task-actions.ts";
import { listedBy, showWorkList } from "~/commands/work/list.ts";
import type { Chosen, Work } from "~/commands/work/work.ts";
import { visitFor } from "~/commands/tasks/task-visit.ts";
import { showMachines } from "~/commands/machines.ts";
import { showMemory } from "~/commands/stored/memory.ts";
import { showTodos } from "~/commands/stored/todos.ts";
import { showUndo } from "~/commands/undo.ts";
import { type ChatWord, chatWordTable } from "~/commands/command-line/words.ts";
import type { App } from "~/app.ts";
import { chooseDefaultModel } from "~/models/choose-default.ts";
import { chooseThinking } from "~/models/choose-thinking.ts";
import { modelKey } from "~/config/settings.ts";
import { saveCurrentSession } from "~/sessions/current-session.ts";
import { describeFailure, Interrupted } from "~/support/interrupt.ts";
import { listTasks } from "~/tasks/state.ts";

type SwitchWord = Exclude<ChatWord, "compact" | "history" | "update">;

export function reopenedForMachines(
  app: App,
  { present, seen }: Stay,
): Extract<Visit, { kind: "session" }> | undefined {
  if (present.kind === "hosted") {
    app.terminal.note("This task sees new machines when it starts again");
    return undefined;
  }
  const { claim, options, sessionId } = present;
  const session = { kind: "named", id: sessionId } as const;
  return { kind: "session", claim, options: { ...options, session }, shows: "nothing", seen };
}

export function switchFor(app: App, word: SwitchWord, stay: Stay, work: Work) {
  return reported(app, () => switched(app, word, stay, work));
}

export function visitChosen(app: App, chosen: Chosen, stay: Stay, work: Work) {
  return reported(app, async () => {
    const tasks = await listTasks(work.tasks());
    const task = await carryOut(
      app,
      listedBy(work, () => tasks),
      chosen,
    );
    const isHere = stay.present.kind === "hosted" && task?.kind === "open" && task.record.id === stay.present.task;
    return task && !isHere ? visitFor(app, task) : undefined;
  });
}

async function reported(app: App, switching: () => Promise<Visit | undefined>) {
  try {
    return await switching();
  } catch (error) {
    if (!(error instanceof Interrupted)) app.terminal.fail(describeFailure(error));
    return undefined;
  }
}

async function switched(app: App, word: SwitchWord, stay: Stay, work: Work): Promise<Visit | undefined> {
  const { present, conversation, model, seen } = stay;
  const { terminal } = app;
  const { place, options, sessionId } = present;
  switch (word) {
    case "help":
      terminal.print(chatWordTable());
      return undefined;
    case "todos":
      await showTodos(app, place);
      return undefined;
    case "machines":
      return (await showMachines(app)) ? reopenedForMachines(app, stay) : undefined;
    case "undo":
      await showUndo(app, place);
      return undefined;
    case "memory":
      await showMemory(app, place);
      return undefined;
    case "settings":
      await noteWhatCounts(app, model, await showSettings(app, model));
      return undefined;
    case "new": {
      const session = { kind: "new" } as const;
      const claim = await claimAgent(app, place.kind, session, { measures: "turns" });
      return { kind: "session", claim, options: { ...options, session }, shows: "conversation" };
    }
    case "sessions": {
      const id = (await askSession(app, place, sessionId))?.id;
      if (id === undefined) return undefined;
      if (id === sessionId) {
        saveCurrentSession(place.sessions, id);
        return undefined;
      }
      const session = { kind: "named", id } as const;
      const claim = await claimAgent(app, place.kind, session, { measures: "turns" });
      const onArrival = () => saveCurrentSession(place.sessions, id);
      return { kind: "session", claim, options: { ...options, session }, shows: "conversation", onArrival };
    }
    case "global": {
      const kind = place.kind === "global" ? "folder" : "global";
      const session = { kind: "current" } as const;
      const claim = await claimAgent(app, kind, session, { measures: "turns" });
      return { kind: "session", claim, options: { ...options, place: kind, session }, shows: "conversation" };
    }
    case "models": {
      const chosen = await chooseDefaultModel(app);
      if (!chosen) return undefined;
      await chooseThinking(app, chosen);
      if (present.kind === "hosted") {
        terminal.note("This task keeps its model");
        return undefined;
      }
      if (modelKey(chosen) === modelKey(model)) {
        await followThinking(app, chosen, model);
        return undefined;
      }
      const session = { kind: "named", id: sessionId } as const;
      const same = { ...options, requestedModel: undefined, session };
      return { kind: "session", claim: present.claim, options: same, shows: "nothing", seen };
    }
    case "cron": {
      const stopsOnLeaving = present.kind === "here";
      const chosen = await chooseSchedule(app, { sessionId, sessions: place.sessions, conversation, stopsOnLeaving });
      const isHere = chosen?.session === join(place.sessions, sessionId);
      return chosen && !isHere ? visitSchedule(app, chosen) : undefined;
    }
    case "tasks":
    case "b":
      await showWorkList(app, work);
      return undefined;
    default:
      return word satisfies never;
  }
}
