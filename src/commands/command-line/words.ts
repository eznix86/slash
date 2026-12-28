import { retiredNote, settingNamed, SETTINGS } from "~/config/setting-table.ts";
import { shellLineIn } from "~/support/user-command.ts";

export type Group = "start" | "look" | "setup" | "keys";

type Word = {
  group: Group;
  aliases: readonly string[];
  position: "first" | "alone" | "chat";
  inChat: boolean;
  takesGlobal?: boolean;
  switches?: boolean;
  does: string;
};

export const WORDS = {
  chat: {
    group: "start",
    aliases: ["c"],
    position: "first",
    inChat: false,
    does: "chat: ask again after each answer, as -i",
  },
  new: { group: "start", aliases: ["n"], position: "first", inChat: true, switches: true, does: "start a new session" },
  global: {
    group: "start",
    aliases: ["g"],
    position: "first",
    inChat: true,
    switches: true,
    does: "talk in the conversation of no folder, or leave it in a chat",
  },
  b: {
    group: "start",
    aliases: [],
    position: "first",
    inChat: true,
    does: "run the prompt in the background, as -b. Alone, as tasks",
  },
  sessions: {
    group: "look",
    aliases: ["session", "s"],
    position: "alone",
    inChat: true,
    takesGlobal: true,
    switches: true,
    does: "choose a session",
  },
  history: {
    group: "look",
    aliases: [],
    position: "alone",
    inChat: true,
    takesGlobal: true,
    does: "print the whole conversation",
  },
  tasks: {
    group: "look",
    aliases: ["task"],
    position: "alone",
    inChat: true,
    does: "list, open and stop background runs",
  },
  todos: {
    group: "look",
    aliases: ["todo", "t"],
    position: "alone",
    inChat: true,
    takesGlobal: true,
    does: "show and edit the todo list",
  },
  undo: {
    group: "look",
    aliases: [],
    position: "alone",
    inChat: true,
    takesGlobal: true,
    does: "put the files back as they were before the last run",
  },
  usage: {
    group: "look",
    aliases: ["insight"],
    position: "alone",
    inChat: true,
    takesGlobal: true,
    does: "show what fills the context, cache misses and cost",
  },
  compact: {
    group: "look",
    aliases: [],
    position: "alone",
    inChat: true,
    takesGlobal: true,
    does: "summarize the conversation to make it smaller. In a chat, words after it say what to keep",
  },
  sandbox: {
    group: "look",
    aliases: ["blocked"],
    position: "alone",
    inChat: true,
    takesGlobal: true,
    does: "see what the sandbox blocked, and change its rules",
  },
  setup: {
    group: "setup",
    aliases: [],
    position: "alone",
    inChat: false,
    does: "choose the provider and models again, step by step",
  },
  providers: {
    group: "setup",
    aliases: ["provider", "p"],
    position: "alone",
    inChat: false,
    does: "connect or disconnect a provider",
  },
  models: {
    group: "setup",
    aliases: ["model", "m"],
    position: "alone",
    inChat: true,
    switches: true,
    does: "choose the default model",
  },
  settings: {
    group: "setup",
    aliases: ["setting", "config", "configs"],
    position: "alone",
    inChat: true,
    takesGlobal: true,
    does: "show and change the settings",
  },
  machines: {
    group: "setup",
    aliases: ["machine"],
    position: "alone",
    inChat: true,
    does: "add and remove the machines that the agent reaches over SSH",
  },
  memory: {
    group: "setup",
    aliases: ["memories"],
    position: "alone",
    inChat: true,
    takesGlobal: true,
    does: "show and edit what the agent remembers",
  },
  cron: { group: "setup", aliases: [], position: "alone", inChat: true, does: "list, open and remove schedules" },
  update: { group: "setup", aliases: [], position: "alone", inChat: true, does: "update slash to the newest version" },
  help: { group: "setup", aliases: ["h"], position: "alone", inChat: true, does: "show the help" },
  exit: { group: "keys", aliases: ["quit"], position: "chat", inChat: true, does: "leave a chat, as esc does" },
} as const satisfies Record<string, Word>;

export const DELETE_SESSION = "delete";
export const MACHINE_VERBS = ["add", "remove"] as const;
export const REMOVE_SCHEDULE = "remove";
export const UNDO_BACK = "back";
export const UNDO_YES = "--yes";
export const UNDO_OLDER = "--older";
export const TASK_VERBS = ["read", "stop"] as const;

export type WordName = keyof typeof WORDS;
type NamesOf<Kind> = { [Name in WordName]: (typeof WORDS)[Name] extends Kind ? Name : never }[WordName];
export type FirstWord = NamesOf<{ position: "first" }>;
export type AloneWord = NamesOf<{ position: "alone" }>;
export type SlashCommand = NamesOf<{ inChat: true }>;

export function wordNamed(text: string): WordName | undefined {
  const wanted = text.toLowerCase();
  return names().find((name) => spellings(name).includes(wanted));
}

export function isFirstWord(name: WordName | undefined): name is FirstWord {
  return name !== undefined && WORDS[name].position === "first";
}

export function isAloneWord(name: WordName | undefined): name is AloneWord {
  return name !== undefined && WORDS[name].position === "alone";
}

export function takesGlobal(name: AloneWord) {
  const word: Word = WORDS[name];
  return word.takesGlobal === true;
}

export type SettingWords = { name: string; value?: string };

export function settingWordsIn([word = "", name = "", value, ...more]: string[]): SettingWords | undefined {
  if (wordNamed(word) !== "settings" || !name || name.startsWith("-")) return undefined;
  if (settingNamed(name) === "web-search" && value !== undefined) return { name, value: [value, ...more].join(" ") };
  if (more.length > 0) return undefined;
  if (value !== undefined) return value && !value.startsWith("-") ? { name, value } : undefined;
  return isSetting(name) ? { name } : undefined;
}

function isSetting(name = "") {
  return retiredNote(name) !== undefined || settingNamed(name) !== undefined;
}

export const SANDBOX_MODES = SETTINGS.sandbox.values;

export const asksForBlocked = (word: string) =>
  word
    .trim()
    .replace(/^\/[ \t]*/, "")
    .toLowerCase() === "blocked";

export function sandboxSwitch(mode: string): SettingWords | undefined {
  const value = SANDBOX_MODES.find((known) => known === mode.toLowerCase());
  return value && { name: "sandbox", value };
}

export function settingLineIn(message: string) {
  const [, word = "", mode = ""] = /^\/[ \t]*([a-z]+)[ \t]+([a-z]+)$/i.exec(message.trim()) ?? [];
  if (wordNamed(word) === "sandbox") return asksForBlocked(word) ? undefined : sandboxSwitch(mode);
  const [, line = ""] = /^\/[ \t]*([a-z]+(?:[ \t]+\S+)+)$/i.exec(message.trim()) ?? [];
  const words = line.split(/[ \t]+/);
  return isSetting(words[1]) ? settingWordsIn(words) : undefined;
}

export function isExitLine(line: string) {
  return wordNamed(line.trim().replace(/^\/[ \t]*/, "")) === "exit";
}

const SCRIPT_FORMS: Partial<Record<WordName, { verbs: readonly string[]; id: RegExp }>> = {
  tasks: { verbs: TASK_VERBS, id: /^\d+$/ },
  cron: { verbs: [REMOVE_SCHEDULE], id: /^[0-9a-f]{6}$/i },
};

export function scriptFormIn(line: string) {
  const [, word = "", verb = "", id = ""] = /^\/[ \t]*([a-z]+)[ \t]+([a-z]+)[ \t]+(\S+)$/i.exec(line.trim()) ?? [];
  const name = wordNamed(word);
  const form = name && SCRIPT_FORMS[name];
  return form?.verbs.includes(verb.toLowerCase()) && form.id.test(id) ? name : undefined;
}

export function isOutsideChat(name: WordName) {
  return !WORDS[name].inChat;
}

export function chatSpellings() {
  return names()
    .filter((name) => WORDS[name].inChat)
    .flatMap((name) => spellings(name).map((spelling) => ({ name, spelling })));
}

export function slashCommandIn(message: string): SlashCommand | undefined {
  const [, text = ""] = /^\/[ \t]*([a-z]+)$/i.exec(message.trim()) ?? [];
  const name = wordNamed(text);
  return name !== undefined && WORDS[name].inChat ? (name as SlashCommand) : undefined;
}

export function switchesIn(message: string) {
  const name = slashCommandIn(message);
  const word: Word | undefined = name && WORDS[name];
  return word?.switches === true;
}

export function isOwnLine(message: string) {
  const isCommand = slashCommandIn(message) !== undefined || settingLineIn(message) !== undefined;
  return isCommand || backgroundPromptIn(message) !== undefined || compactionIn(message) !== undefined;
}

export function compactionIn(message: string) {
  const [, word = "", instructions] = /^\/[ \t]*([a-z]+)(?:\s+(\S[\s\S]*))?$/i.exec(message.trim()) ?? [];
  return wordNamed(word) === "compact" ? { instructions } : undefined;
}

export function steeredCompaction(text: string) {
  if (wordNamed(text.trim()) === "compact") return { instructions: undefined };
  return compactionIn(text);
}

export function backgroundPromptIn(message: string) {
  const [, word = "", prompt] = /^\/[ \t]*([a-z]+)\s+(\S[\s\S]*)$/i.exec(message.trim()) ?? [];
  return wordNamed(word) === "b" ? prompt : undefined;
}

export type TypedLine =
  | { kind: "shell"; line: string }
  | { kind: "background"; prompt: string }
  | { kind: "setting"; setting: SettingWords }
  | { kind: "compact"; instructions: string | undefined }
  | { kind: "command"; command: Exclude<SlashCommand, "compact" | "exit" | "sandbox"> }
  | { kind: "sandbox"; atBlocked: boolean }
  | { kind: "prompt"; prompt: string };

export function typedLine(message: string): TypedLine {
  const line = shellLineIn(message);
  if (line !== undefined) return { kind: "shell", line };
  const background = backgroundPromptIn(message);
  if (background !== undefined) return { kind: "background", prompt: background };
  const setting = settingLineIn(message);
  if (setting) return { kind: "setting", setting };
  const compaction = compactionIn(message);
  if (compaction) return { kind: "compact", ...compaction };
  const command = slashCommandIn(message);
  if (command === "sandbox") return { kind: "sandbox", atBlocked: asksForBlocked(message) };
  if (command && command !== "compact" && command !== "exit") return { kind: "command", command };
  return { kind: "prompt", prompt: message };
}

export function listedWords(group: Group) {
  return names()
    .filter((name) => WORDS[name].group === group)
    .map((name) => {
      const { aliases, inChat, does }: Word = WORDS[name];
      return { name, aliases, inChat, does };
    });
}

export function globalWords() {
  return names().filter(isAloneWord).filter(takesGlobal);
}

function names() {
  return Object.keys(WORDS) as WordName[];
}

function spellings(name: WordName): string[] {
  return [name, ...WORDS[name].aliases];
}
