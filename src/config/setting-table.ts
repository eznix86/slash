export const GROUPS = ["General", "Models", "Safety", "Cost and size"] as const;

export type Group = (typeof GROUPS)[number];

export type Setting = { group: Group } & (
  | { kind: "switch"; key: string; text: string; default: boolean; note?: string; needsNotifier?: true }
  | { kind: "model"; key: string; text: string; default: "builtIn" | "conversation"; note?: string }
  | { kind: "search"; key: string; text: string; default: "all"; note?: string }
  | { kind: "judge"; key: string; text: string; default: "automatic"; note?: string }
  | { kind: "thinking"; key: string; text: string; default: "model"; note?: string }
  | { kind: "amount"; key: string; text: string; default: "off"; note?: string }
  | { kind: "tokens"; key: string; text: string; default: "default" | number; turnsOff?: true; note?: string }
  | { kind: "option"; key: string; text: string; values: readonly string[]; default: string; note?: string }
);

export const SETTINGS = {
  chat: {
    group: "General",
    kind: "switch",
    key: "chatByDefault",
    text: "Chat by default",
    default: false,
    note: "/ <prompt> stays open as a chat. --once runs once",
  },
  model: {
    group: "Models",
    kind: "model",
    key: "model",
    text: "Default model",
    default: "builtIn",
    note: "Every folder uses it. It sets what a run costs",
  },
  thinking: {
    group: "Models",
    kind: "thinking",
    key: "thinking",
    text: "Thinking",
    default: "model",
    note: "Of the default model. More thinking costs more",
  },
  notifications: {
    group: "General",
    kind: "switch",
    key: "notifications",
    text: "Notifications",
    default: true,
    needsNotifier: true,
    note: "When a background task or a scheduled run ends or waits",
  },
  "explore-model": {
    group: "Models",
    kind: "model",
    key: "exploreModel",
    text: "Explore model",
    default: "conversation",
    note: "Subagents that read and search run on it, at its price",
  },
  "worker-model": {
    group: "Models",
    kind: "model",
    key: "workerModel",
    text: "Worker model",
    default: "conversation",
    note: "Subagents that change code run on it, at its price",
  },
  "summary-model": {
    group: "Models",
    kind: "model",
    key: "summaryModel",
    text: "Summary model",
    default: "conversation",
    note: "Shortens long conversations, at its price",
  },
  "ask-first": {
    group: "Safety",
    kind: "switch",
    key: "asksBeforeRisky",
    text: "Ask first",
    default: true,
    note: "Before deletes, pushes, changes outside the folder, deploys and the like",
  },
  "judge-model": {
    group: "Safety",
    kind: "judge",
    key: "judgeModel",
    text: "Judge model",
    default: "automatic",
    note: "Decides which commands are asked about. It costs money on each new command",
  },
  inspect: {
    group: "Safety",
    kind: "switch",
    key: "inspectsInstalls",
    text: "Inspect installs",
    default: true,
    note: "Checks outside packages and scripts before they are installed or run",
  },
  "inspect-model": {
    group: "Safety",
    kind: "judge",
    key: "inspectModel",
    text: "Inspect model",
    default: "automatic",
    note: "Reads outside code before it is installed. It costs money on each new package",
  },
  "web-search": {
    group: "General",
    kind: "search",
    key: "webSearchOff",
    text: "Web search",
    default: "all",
    note: "The services that get the search words",
  },
  sandbox: {
    group: "Safety",
    kind: "option",
    key: "sandbox",
    text: "Sandbox",
    values: ["off", "background", "on"],
    default: "off",
    note: "Experimental. Commands write in the project and reach allowed sites. background: only / -b jobs",
  },
  "cost-limit": {
    group: "Cost and size",
    kind: "amount",
    key: "answerCostLimit",
    text: "Cost limit per answer",
    default: "off",
    note: "In dollars. / asks before going on. A model without prices never reaches it",
  },
  "compact-at": {
    group: "Cost and size",
    kind: "tokens",
    key: "compactAt",
    text: "Compact at",
    default: "default",
    note: "Tokens of context, such as 300K. default is near the end of the context",
  },
  "compact-idle": {
    group: "Cost and size",
    kind: "tokens",
    key: "compactWhenIdle",
    text: "Compact when idle",
    default: 150_000,
    turnsOff: true,
    note: "Above this many tokens, shortly before the cache of the model expires",
  },
  updates: {
    group: "General",
    kind: "option",
    key: "updates",
    text: "Updates",
    values: ["automatic", "tell", "off"],
    default: "automatic",
    note: "automatic installs a new version for the next launch. tell only names it",
  },
  motion: {
    group: "General",
    kind: "switch",
    key: "motion",
    text: "Motion",
    default: true,
    note: "Off: no moving signs, and text comes in whole pieces",
  },
} as const satisfies Record<string, Setting>;

const RETIRED = new Map([
  ["details", "Ctrl+O shows the details"],
  ["subagent-model", "explore-model and worker-model replace subagent-model"],
]);

export const retiredNote = (name: string) => RETIRED.get(name.toLowerCase());

export type SettingName = keyof typeof SETTINGS;
type NamesOf<Kind> = {
  [Name in SettingName]: (typeof SETTINGS)[Name] extends { kind: Kind } ? Name : never;
}[SettingName];
export type SwitchName = NamesOf<"switch">;
export type ModelName = NamesOf<"model">;
export type JudgeName = NamesOf<"judge">;
export type TokensName = NamesOf<"tokens">;
export type OptionName = NamesOf<"option">;
export type OptionValue<Name extends OptionName = OptionName> = (typeof SETTINGS)[Name]["values"][number];

export const settingNames = Object.keys(SETTINGS) as SettingName[];

const INSPECT_SHOWN = false;

export const UNSHOWN: ReadonlySet<SettingName> = new Set(INSPECT_SHOWN ? [] : ["inspect", "inspect-model"]);

const OLD_NAMES: Record<string, SettingName> = { "risky-actions": "ask-first" };

export const settingNamed = (typed: string) => {
  const name = typed.toLowerCase();
  return settingNames.find((one) => one === (OLD_NAMES[name] ?? name));
};

export type NamedSetting = {
  [Name in SettingName]: { name: Name; kind: (typeof SETTINGS)[Name]["kind"] };
}[SettingName];

export const named = (name: SettingName) => ({ name, kind: SETTINGS[name].kind }) as NamedSetting;
