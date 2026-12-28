import {
  type AloneWord,
  asksForBlocked,
  DELETE_SESSION,
  type FirstWord,
  isAloneWord,
  MACHINE_VERBS,
  REMOVE_SCHEDULE,
  sandboxSwitch,
  settingWordsIn,
  takesGlobal,
  TASK_VERBS,
  UNDO_BACK,
  UNDO_OLDER,
  UNDO_YES,
  wordNamed,
} from "~/commands/command-line/words.ts";
import type { PlaceKind } from "~/sessions/place.ts";
import type { Change } from "~/todos/list.ts";
import type { Action } from "~/commands/command-line/action.ts";

type ScriptReader = (args: string[], place: PlaceKind) => Action | undefined;

const IN_SCRIPTS: Partial<Record<AloneWord, ScriptReader>> = {
  todos(args, place) {
    const change = todoChange(args);
    return change && { kind: "todos", place, change };
  },
  sessions([action = "", id, ...more], place) {
    if (action.toLowerCase() !== DELETE_SESSION || id === undefined || more.length > 0) return undefined;
    return { kind: "deleteSession", place, id };
  },
  cron([action = "", id, ...more]) {
    if (action.toLowerCase() !== REMOVE_SCHEDULE || id === undefined || more.length > 0) return undefined;
    return { kind: "removeSchedule", id };
  },
  undo(args, place) {
    const undo = undoChange(args);
    return undo && { kind: "undo", place, ...undo };
  },
  sandbox([mode = "", ...more]) {
    const setting = more.length === 0 ? sandboxSwitch(mode) : undefined;
    return setting && { kind: "settings", setting };
  },
  settings(args) {
    const setting = settingWordsIn(["settings", ...args]);
    return setting && { kind: "settings", setting };
  },
  tasks([action = "", id = "", ...more]) {
    const verb = TASK_VERBS.find((known) => known === action.toLowerCase());
    if (!verb || !/^\d+$/.test(id) || more.length > 0) return undefined;
    return { kind: verb === "read" ? "readTask" : "stopTask", id: Number(id) };
  },
  machines([action = "", name, ...more]) {
    const verb = MACHINE_VERBS.find((known) => known === action.toLowerCase());
    if (!verb || !name || more.length > 0) return undefined;
    return { kind: "machines", change: { verb, name } };
  },
};

export function wordAction(rest: string[], first: Set<FirstWord>, place: PlaceKind): Action | undefined {
  const [word = "", ...args] = rest;
  const name = wordNamed(word);
  if (!isAloneWord(name)) return undefined;
  const isAsked = standsAlone(name, first);
  if (args.length === 0) return isAsked ? wordAlone(name, place, word) : undefined;
  if (args.length === 1 && (args[0] === "--help" || args[0] === "-h")) return { kind: "help" };
  return isAsked && !asksForBlocked(word) ? IN_SCRIPTS[name]?.(args, place) : undefined;
}

function standsAlone(name: AloneWord, first: Set<FirstWord>) {
  return first.size === 0 || (takesGlobal(name) && first.size === 1 && first.has("global"));
}

function undoChange(more: string[]) {
  const isBack = more[0]?.toLowerCase() === UNDO_BACK;
  const flags = isBack ? more.slice(1) : more;
  const isConfirmed = flags[0] === UNDO_YES;
  const older = isConfirmed ? flags.slice(1) : flags;
  if (older.some((flag) => flag !== UNDO_OLDER) || (isBack && older.length > 0)) return undefined;
  return { direction: isBack ? ("back" as const) : ("undo" as const), isConfirmed, past: older.length };
}

function todoChange([verb, ...more]: string[]): Change | undefined {
  if (more.length === 0) return undefined;
  if (verb === "add") return { kind: "add", text: more.join(" ") };
  const [id = "", ...extra] = more;
  if (extra.length > 0 || !/^\d+$/.test(id)) return undefined;
  if (verb === "done") return { kind: "set", id: Number(id), state: "done" };
  return verb === "remove" ? { kind: "remove", id: Number(id) } : undefined;
}

function wordAlone(word: AloneWord, place: PlaceKind, typed: string): Action {
  switch (word) {
    case "sandbox":
      return { kind: "sandbox", place, atBlocked: asksForBlocked(typed) };
    case "settings":
      return { kind: word, ...(place === "global" && { place }) };
    case "sessions":
      return { kind: "sessions", place };
    case "history":
      return { kind: "history", place };
    case "todos":
      return { kind: "todos", place };
    case "usage":
      return { kind: "usage", place };
    case "undo":
      return { kind: "undo", place, direction: "undo", isConfirmed: false, past: 0 };
    case "memory":
      return { kind: "memory", place };
    case "compact":
      return { kind: "compact", place };
    case "tasks":
    case "cron":
    case "machines":
    case "models":
    case "providers":
    case "setup":
    case "update":
    case "help":
      return { kind: word };
  }
}
