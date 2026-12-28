import { retiredNote, settingNamed } from "~/config/setting-table.ts";
import { shellLineIn } from "~/support/user-command.ts";

type Word = {
  aliases: readonly string[];
  position: "first" | "alone" | "chat";
  inChat: boolean;
  takesGlobal?: boolean;
  switches?: boolean;
  does: string;
};

export const WORDS = {
  new: { aliases: ["n"], position: "first", inChat: true, switches: true, does: "start a new session" },
  chat: { aliases: ["c"], position: "first", inChat: false, does: "chat, as -i" },
  global: {
    aliases: ["g"],
    position: "first",
    inChat: true,
    switches: true,
    does: "talk in the conversation of no folder, or leave it in a chat",
  },
  b: {
    aliases: [],
    position: "first",
    inChat: true,
    does: "run the prompt in the background, as -b. Alone, as tasks",
  },
  tasks: { aliases: ["task"], position: "alone", inChat: true, does: "list, open and stop background runs" },
  sessions: {
    aliases: ["session", "s"],
    position: "alone",
    inChat: true,
    takesGlobal: true,
    switches: true,
    does: "choose a session",
  },
  models: {
    aliases: ["model", "m"],
    position: "alone",
    inChat: true,
    switches: true,
    does: "choose the default model",
  },
  providers: { aliases: ["provider", "p"], position: "alone", inChat: false, does: "connect or disconnect a provider" },
  setup: { aliases: [], position: "alone", inChat: false, does: "choose the provider and models again, step by step" },
  history: {
    aliases: [],
    position: "alone",
    inChat: true,
    takesGlobal: true,
    does: "print the whole conversation",
  },
  usage: {
    aliases: ["insight"],
    position: "alone",
    inChat: true,
    takesGlobal: true,
    does: "show what fills the context, cache misses and cost",
  },
  todos: {
    aliases: ["todo", "t"],
    position: "alone",
    inChat: true,
    takesGlobal: true,
    does: "show and edit the todo list",
  },
  undo: {
    aliases: [],
    position: "alone",
    inChat: true,
    takesGlobal: true,
    does: "put the files back as they were before the last run",
  },
  memory: {
    aliases: ["memories"],
    position: "alone",
    inChat: true,
    takesGlobal: true,
    does: "show and edit what the agent remembers",
  },
  machines: {
    aliases: ["machine"],
    position: "alone",
    inChat: true,
    does: "add and remove the machines that the agent reaches over SSH",
  },
  cron: { aliases: [], position: "alone", inChat: true, does: "list, open and remove schedules" },
  settings: {
    aliases: ["setting", "config", "configs"],
    position: "alone",
    inChat: true,
    takesGlobal: true,
    does: "show and change the settings",
  },
  compact: {
    aliases: [],
    position: "alone",
    inChat: true,
    takesGlobal: true,
    does: "summarize the conversation to make it smaller. In a chat, words after it say what to keep",
  },
  update: { aliases: [], position: "alone", inChat: true, does: "update slash to the newest version" },
  help: { aliases: ["h"], position: "alone", inChat: true, does: "show the help" },
  exit: { aliases: ["quit"], position: "chat", inChat: true, does: "leave the chat" },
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

export function settingLineIn(message: string) {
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
  | { kind: "command"; command: Exclude<SlashCommand, "compact" | "exit"> }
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
  if (command && command !== "compact" && command !== "exit") return { kind: "command", command };
  return { kind: "prompt", prompt: message };
}

export function wordTable() {
  const words = names()
    .filter((name) => WORDS[name].position !== "chat")
    .map((name): Row => [spellings(name).join(", "), `${WORDS[name].position}: ${WORDS[name].does}`]);
  return table([
    ...words,
    [`sessions ${DELETE_SESSION} <id>`, "delete one session"],
    [TASK_VERBS.map((verb) => `tasks ${verb} <n>`).join(", "), "one background run, in a script"],
    [`undo [${UNDO_BACK}] [${UNDO_YES}]`, "undo, or take the last undo back, in a script"],
    [`cron ${REMOVE_SCHEDULE} <id>`, "remove one schedule, in a script"],
    [MACHINE_VERBS.map((verb) => `machines ${verb} <name>`).join(", "), "one machine, in a script"],
  ]);
}

export function slashCommandTable() {
  const words = names()
    .filter((name) => WORDS[name].inChat)
    .map((name): Row => [
      spellings(name)
        .map((spelling) => `/${spelling}`)
        .join(", "),
      WORDS[name].does,
    ]);
  return table([...words, ["!<command>", "run a shell command yourself and hand the result to the agent"]]);
}

function names() {
  return Object.keys(WORDS) as WordName[];
}

function spellings(name: WordName): string[] {
  return [name, ...WORDS[name].aliases];
}

type Row = [left: string, right: string];

function table(rows: Row[]) {
  const widest = Math.max(...rows.map(([left]) => left.length));
  return rows.map(([left, right]) => `  ${left.padEnd(widest)}  ${right}`);
}
