import { optionsParser } from "~/commands/command-line/options.ts";
import {
  DELETE_SESSION,
  globalWords,
  type Group,
  listedWords,
  MACHINE_VERBS,
  REMOVE_SCHEDULE,
  SANDBOX_MODES,
  TASK_VERBS,
  UNDO_BACK,
  UNDO_OLDER,
  UNDO_YES,
  type WordName,
} from "~/commands/command-line/words.ts";
import { COMMAND_NAME } from "~/config/name.ts";
import type { Palette } from "~/console/rendering/palette.ts";
import { hungRows, pairRows, widest } from "~/console/rendering/pairs.ts";

export type Sheet = { columns: number; palette: Palette };

type Entry = { name: string; does: string; also?: readonly string[] };

type Section = { title: string; note?: string; entries: readonly Entry[] };

const WHOLE_INPUT = "Type the word alone.";

const TITLES = {
  start: "Start",
  look: "Look back",
  setup: "Set up",
  keys: "While it works",
} satisfies Record<Group, string>;

const PROMPT_LINES: readonly Entry[] = [
  { name: "<prompt>", does: "run it once in this folder" },
  { name: "! <command>", does: "run a shell command yourself and hand the result to the agent" },
];

const KEYS: readonly Entry[] = [
  { name: "/", does: "write to the agent" },
  { name: "ctrl+t", does: "change how much the model thinks" },
  { name: "ctrl+o", does: "show or hide the details" },
  { name: "ctrl+b", does: "send the run to the background" },
  { name: "esc", does: "stop the run, as ctrl+c does" },
];

const CHAT_FORMS: Partial<Record<WordName, Entry>> = {
  b: { name: "/b <prompt>", does: "start a background run in this folder" },
  compact: { name: "/compact <instructions>", does: "summarize, and say what to keep" },
  settings: { name: "/settings <name> [value]", does: "show or change one setting" },
};

const TASKS_DO = { read: "read one background run", stop: "stop one background run" };

const MACHINES_DO = { add: "add one machine", remove: "remove one machine" };

const SCRIPTS: readonly Entry[] = [
  { name: `sessions ${DELETE_SESSION} <id>`, does: "delete one session" },
  ...TASK_VERBS.map((verb) => ({ name: `tasks ${verb} <n>`, does: TASKS_DO[verb] })),
  { name: `undo [${UNDO_BACK}] [${UNDO_YES}]`, does: "undo, or take the last undo back" },
  { name: `undo [${UNDO_YES}] ${UNDO_OLDER}`, does: "undo the run before the last one" },
  { name: `cron ${REMOVE_SCHEDULE} <id>`, does: "remove one schedule" },
  ...MACHINE_VERBS.map((verb) => ({ name: `machines ${verb} <name>`, does: MACHINES_DO[verb] })),
  { name: "todos add <text>", does: "add a todo" },
  { name: "todos done <id>", does: "check off a todo" },
  { name: "todos remove <id>", does: "remove a todo" },
  { name: "settings <name> [value]", does: "change a setting, or print it without a value" },
  { name: "sandbox, blocked", does: "print the rules and what was blocked" },
  { name: `sandbox ${SANDBOX_MODES.join("|")}`, does: "turn the sandbox on or off" },
];

export function helpPage({ columns, palette }: Sheet) {
  const usage = [
    `Usage: ${COMMAND_NAME} [options] <prompt>`,
    `       ${COMMAND_NAME} <command>`,
    "Runs a coding agent in this folder. The prompt can also come from stdin.",
  ].flatMap((line, at) => hungRows(line, columns, at < 2 ? 7 : 0));
  const options = optionsParser().options.map(({ flags, description }) => ({ name: flags, does: description }));
  const sections: Section[] = [
    {
      title: TITLES.start,
      note: "A prompt can follow each word.",
      entries: [...PROMPT_LINES, ...wordEntries("start")],
    },
    { title: TITLES.look, note: WHOLE_INPUT, entries: [...wordEntries("look"), globalEntry()] },
    { title: TITLES.setup, note: WHOLE_INPUT, entries: wordEntries("setup") },
    { title: "In scripts", entries: SCRIPTS },
    { title: "Options", note: "Options stand before the prompt.", entries: options },
    {
      title: TITLES.keys,
      entries: [
        ...KEYS,
        { name: "!<command>", does: "run your own command, in a run or a chat" },
        ...chatEntries("keys"),
      ],
    },
  ];
  return `${[...usage, ...sectionRows(sections, { columns, palette })].join("\n")}\n`;
}

export function chatHelpPage(sheet: Sheet) {
  const sections: Section[] = [
    { title: TITLES.start, entries: chatEntries("start") },
    { title: TITLES.look, entries: chatEntries("look") },
    { title: TITLES.setup, entries: chatEntries("setup") },
    {
      title: TITLES.keys,
      entries: [
        ...KEYS,
        ...chatEntries("keys"),
        { name: "!<command>", does: "run a shell command yourself and hand the result to the agent" },
      ],
    },
  ];
  return sectionRows(sections, sheet).slice(1).join("\n");
}

function globalEntry(): Entry {
  const words = globalWords().join(", ");
  return { name: "g <word>", does: `the same for the conversation of no folder: ${words}` };
}

function wordEntries(group: Group): Entry[] {
  return listedWords(group).map(({ name, aliases, does }) => ({ name, does, also: aliases }));
}

function chatEntries(group: Group): Entry[] {
  return listedWords(group)
    .filter(({ inChat }) => inChat)
    .flatMap(({ name, aliases, does }) => {
      const form = CHAT_FORMS[name];
      const word = { name: `/${name}`, does, also: aliases.map((alias) => `/${alias}`) };
      return form ? [word, form] : [word];
    });
}

function sectionRows(sections: readonly Section[], { columns, palette }: Sheet) {
  const column = widest(sections.flatMap(({ entries }) => entries.map(({ name }) => name)));
  return sections.flatMap(({ title, note, entries }) => [
    "",
    ...hungRows(palette.strong(title), columns, 0),
    ...(note ? hungRows(`  ${palette.dim(note)}`, columns, 2) : []),
    ...entries.flatMap(({ name, does, also = [] }) => {
      const short = also.length > 0 ? ` ${palette.dim(`(${also.join(", ")})`)}` : "";
      return pairRows({ name: palette.text(name), text: `${palette.muted(does)}${short}` }, { columns, column });
    }),
  ]);
}
