import { clean } from "~/console/rendering/clean.ts";
import { flatten } from "~/console/rendering/one-line.ts";
import { looksSecret } from "~/memory/secret.ts";

export type Tool = {
  verbs: [running: string, done: string, plain: string];
  argument: string;
  work: [running: string, done: string];
  noun: string;
  shown?: (argument: string) => string;
};

export const WEB_SEARCH_TOOL = "web_search";
export const WEB_READ_TOOL = "web_read";
export const REMEMBER_TOOL = "remember";
export const NAME_SESSION_TOOL = "name_session";
export const MODELS_TOOL = "available_models";

const withoutScheme = (address: string) => address.replace(/^https?:\/\/(www\.)?/i, "").replace(/\/$/, "");

const TOOLS: Record<string, Tool> = {
  bash: { verbs: ["Running", "Ran", "run"], argument: "command", work: ["running", "ran"], noun: "command" },
  read: { verbs: ["Reading", "Read", "read"], argument: "path", work: ["reading", "read"], noun: "file" },
  write: { verbs: ["Writing", "Wrote", "write"], argument: "path", work: ["writing", "wrote"], noun: "file" },
  edit: { verbs: ["Editing", "Edited", "edit"], argument: "path", work: ["editing", "edited"], noun: "file" },
  grep: { verbs: ["Searching", "Searched", "search"], argument: "pattern", work: ["running", "ran"], noun: "search" },
  find: { verbs: ["Finding", "Found", "find"], argument: "glob", work: ["running", "ran"], noun: "search" },
  terminal: { verbs: ["Using", "Used", "use"], argument: "id", work: ["taking", "took"], noun: "terminal step" },
  [REMEMBER_TOOL]: {
    verbs: ["Remembering", "Remembered", "remember"],
    argument: "note",
    work: ["changing", "changed"],
    noun: "note",
  },
  [NAME_SESSION_TOOL]: {
    verbs: ["Naming the session ·", "Named the session ·", "name the session ·"],
    argument: "name",
    work: ["naming", "named"],
    noun: "session",
  },
  [MODELS_TOOL]: {
    verbs: ["Looking up models ·", "Looked up models ·", "look up models ·"],
    argument: "search",
    work: ["running", "ran"],
    noun: "model lookup",
  },
  ask_user: { verbs: ["Asking:", "Asked:", "ask:"], argument: "question", work: ["asking", "asked"], noun: "question" },
  add_machine: {
    verbs: ["Adding a machine", "Added the machine", "add the machine"],
    argument: "host",
    work: ["asking about", "asked about"],
    noun: "machine",
  },
  edit_machine: {
    verbs: ["Changing a machine", "Changed the machine", "change the machine"],
    argument: "machine",
    work: ["asking about", "asked about"],
    noun: "machine",
  },
  remove_machine: {
    verbs: ["Removing a machine", "Removed the machine", "remove the machine"],
    argument: "machine",
    work: ["asking about", "asked about"],
    noun: "machine",
  },
  change_machine: {
    verbs: ["Switching to", "Switched to", "switch to"],
    argument: "machine",
    work: ["asking about", "asked about"],
    noun: "machine",
  },
  [WEB_SEARCH_TOOL]: {
    verbs: ["Searching the web for", "Searched the web for", "search the web for"],
    argument: "query",
    work: ["running", "ran"],
    noun: "web search",
  },
  [WEB_READ_TOOL]: {
    verbs: ["Reading", "Read", "read"],
    argument: "url",
    work: ["reading", "read"],
    noun: "page",
    shown: withoutScheme,
  },
};
const OTHER_TOOL: Tool = { verbs: ["Running", "Ran", "run"], argument: "", work: ["using", "used"], noun: "tool" };

export const toolNamed = (name: string) => TOOLS[name] ?? OTHER_TOOL;

export const BACKGROUND_TOOL = "background";
export const SCHEDULE_TOOL = "schedule";
export const TASK_TOOL = "task";
export const TERMINAL_TOOL = "terminal";
export const ASK_TOOL = "ask_user";
export const ADD_MACHINE_TOOL = "add_machine";
export const EDIT_MACHINE_TOOL = "edit_machine";
export const REMOVE_MACHINE_TOOL = "remove_machine";
export const CHANGE_MACHINE_TOOL = "change_machine";
export const MACHINE_TOOLS = [ADD_MACHINE_TOOL, EDIT_MACHINE_TOOL, REMOVE_MACHINE_TOOL, CHANGE_MACHINE_TOOL];
export const USER_COMMAND = "!";

type Verbs = Tool["verbs"];

const BACKGROUND_VERBS = {
  list: ["Listing", "Listed", "list"],
  read: ["Reading", "Read", "read"],
  stop: ["Stopping", "Stopped", "stop"],
} satisfies Record<string, Verbs>;

const SCHEDULE_VERBS = {
  create: ["Scheduling", "Scheduled", "schedule"],
  list: ["Listing", "Listed", "list"],
  remove: ["Removing", "Removed", "remove"],
} satisfies Record<string, Verbs>;

const TASK_VERBS = {
  start: ["Starting", "Started", "start"],
  list: ["Listing", "Listed", "list"],
  read: ["Reading", "Read", "read"],
  stop: ["Stopping", "Stopped", "stop"],
} satisfies Record<string, Verbs>;

const TERMINAL_VERBS = {
  open: ["Opening a terminal", "Opened a terminal", "open a terminal"],
  type: ["Typing in", "Typed in", "type in"],
  read: ["Reading", "Read", "read"],
  close: ["Closing", "Closed", "close"],
} satisfies Record<string, Verbs>;

const MODELS_VERBS: Verbs = ["Looking up models", "Looked up models", "look up models"];

const MEMORY_VERBS = {
  add: ["Remembering:", "Remembered:", "remember:"],
  change: ["Changing a note:", "Changed a note:", "change a note:"],
  remove: ["Forgetting:", "Forgot:", "forget:"],
} satisfies Record<string, Verbs>;

type Call = { name: string; args: Record<string, unknown>; subject?: string };

const NAMED_BY_PATH = ["read", "write", "edit"];

export function onMachine(name: string, { machine }: Record<string, unknown>, target: string) {
  if (typeof machine !== "string") return { on: "", target };
  if (NAMED_BY_PATH.includes(name)) return { on: "", target: `${machine}:${target}` };
  return { on: ` on ${machine} ·`, target };
}

type Words = { verbs: Verbs; target: string; on?: string; by?: string };

export function wordsOf({ name, args, subject }: Call): Words {
  if (name === WEB_SEARCH_TOOL && subject !== undefined) return searchedWords(args, subject);
  if (name === BACKGROUND_TOOL) return backgroundWords(args, subject);
  if (name === SCHEDULE_TOOL) return scheduleWords(args, subject);
  if (name === TASK_TOOL) return taskWords(args, subject);
  if (name === TERMINAL_TOOL) return terminalWords(args, subject);
  if (name === REMEMBER_TOOL) return memoryWords(args);
  if (name === MODELS_TOOL) return modelsWords(args);
  if (MACHINE_TOOLS.includes(name)) return machineToolWords(name, args, subject);
  if ((name === ASK_TOOL || name === NAME_SESSION_TOOL) && subject !== undefined) {
    return { verbs: toolNamed(name).verbs, target: subject };
  }
  const tool = toolNamed(name);
  const target = String(args[tool.argument] ?? name);
  return { verbs: tool.verbs, ...onMachine(name, args, tool.shown?.(target) ?? target) };
}

function searchedWords({ query }: Record<string, unknown>, service: string) {
  const [, , plain] = toolNamed(WEB_SEARCH_TOOL).verbs;
  const verbs: Verbs = ["Searching the web ·", "Searched the web ·", plain];
  return { verbs, target: String(query ?? ""), by: clean(service) };
}

function backgroundWords({ action, id }: Record<string, unknown>, title = `job ${id}`) {
  if (action === "read") return { verbs: BACKGROUND_VERBS.read, target: `the output of ${title}` };
  if (action === "stop") return { verbs: BACKGROUND_VERBS.stop, target: title };
  return { verbs: BACKGROUND_VERBS.list, target: "background work" };
}

function scheduleWords({ action, id, title }: Record<string, unknown>, subject?: string) {
  const named = subject ?? String(title ?? `schedule ${id}`);
  if (action === "create") return { verbs: SCHEDULE_VERBS.create, target: named };
  if (action === "remove") return { verbs: SCHEDULE_VERBS.remove, target: named };
  return { verbs: SCHEDULE_VERBS.list, target: "schedules" };
}

function taskWords({ action, id, title, prompt }: Record<string, unknown>, subject?: string) {
  if (action === "read") return { verbs: TASK_VERBS.read, target: `task ${id}` };
  if (action === "stop") return { verbs: TASK_VERBS.stop, target: `task ${id}` };
  if (action === "list") return { verbs: TASK_VERBS.list, target: "tasks" };
  const [line] = String(title ?? prompt ?? "")
    .trim()
    .split("\n");
  return { verbs: TASK_VERBS.start, target: subject ?? `a task: ${line}` };
}

function terminalWords({ action, id, command, text, keys }: Record<string, unknown>, subject?: string) {
  if (action === "open") return { verbs: TERMINAL_VERBS.open, target: subject ?? String(command ?? "shell") };
  if (action === "close") return { verbs: TERMINAL_VERBS.close, target: subject ?? String(id) };
  if (action === "read") return { verbs: TERMINAL_VERBS.read, target: `the screen of ${id}` };
  const typed = String(text ?? "").trim();
  const pressed = Array.isArray(keys) ? keys.map(String).filter((key) => !typed || key !== "enter") : [];
  return { verbs: TERMINAL_VERBS.type, target: `${id} · ${[flatten(typed), ...pressed].filter(Boolean).join(" ")}` };
}

function modelsWords({ search }: Record<string, unknown>) {
  const words = typeof search === "string" ? flatten(clean(search)).trim() : "";
  if (words) return { verbs: toolNamed(MODELS_TOOL).verbs, target: words };
  return { verbs: MODELS_VERBS, target: "" };
}

const NOT_DONE: Record<string, string> = {
  [ADD_MACHINE_TOOL]: "Didn't add",
  [EDIT_MACHINE_TOOL]: "Didn't change",
  [REMOVE_MACHINE_TOOL]: "Didn't remove",
  [CHANGE_MACHINE_TOOL]: "Didn't switch to",
};

function machineToolWords(tool: string, { host, name, machine }: Record<string, unknown>, done?: string) {
  const [doing, did, plain] = toolNamed(tool).verbs;
  const named = tool === ADD_MACHINE_TOOL ? [name, host] : [machine ?? "this computer"];
  const asked = named.filter(Boolean).map((part) => flatten(clean(String(part))));
  const verbs: Verbs = [doing, done === undefined ? NOT_DONE[tool]! : did, plain];
  return { verbs, target: done ?? asked.join(" · ") };
}

function memoryWords({ action, note }: Record<string, unknown>) {
  const text = String(note ?? "");
  const verbs =
    action === "change" ? MEMORY_VERBS.change : action === "remove" ? MEMORY_VERBS.remove : MEMORY_VERBS.add;
  return { verbs, target: looksSecret(text) ? "something that looks like a secret" : text };
}
