export type Setting =
  | { kind: "switch"; key: string; text: string; default: boolean; note?: string; needsNotifier?: true }
  | { kind: "model"; key: string; text: string; default: "builtIn" | "conversation"; note?: string }
  | { kind: "thinking"; key: string; text: string; default: "model"; note?: string }
  | { kind: "amount"; key: string; text: string; default: "off"; note?: string }
  | { kind: "tokens"; key: string; text: string; default: "default" | number; turnsOff?: true; note?: string }
  | { kind: "option"; key: string; text: string; values: readonly string[]; default: string; note?: string };

export const SETTINGS = {
  chat: {
    kind: "switch",
    key: "chatByDefault",
    text: "Chat by default",
    default: false,
    note: "/ <prompt> stays open as a chat. --once runs once",
  },
  model: {
    kind: "model",
    key: "model",
    text: "Default model",
    default: "builtIn",
    note: "Every folder uses it. It sets what a run costs",
  },
  thinking: {
    kind: "thinking",
    key: "thinking",
    text: "Thinking",
    default: "model",
    note: "Of the default model. More thinking costs more",
  },
  notifications: {
    kind: "switch",
    key: "notifications",
    text: "Notifications",
    default: true,
    needsNotifier: true,
    note: "When a background task or a scheduled run ends or waits",
  },
  "subagent-model": {
    kind: "model",
    key: "subagentModel",
    text: "Subagent model",
    default: "conversation",
    note: "Subagents run on it, at its price",
  },
  "risky-actions": {
    kind: "switch",
    key: "asksBeforeRisky",
    text: "Ask before risky actions",
    default: true,
    note: "Deletes, pushes, changes outside the folder, deploys and the like",
  },
  "cost-limit": {
    kind: "amount",
    key: "answerCostLimit",
    text: "Cost limit per answer",
    default: "off",
    note: "In dollars. / asks before going on. A model without prices never reaches it",
  },
  "compact-at": {
    kind: "tokens",
    key: "compactAt",
    text: "Compact at",
    default: "default",
    note: "Tokens of context, such as 300K. default is near the end of the context",
  },
  "compact-idle": {
    kind: "tokens",
    key: "compactWhenIdle",
    text: "Compact when idle",
    default: 150_000,
    turnsOff: true,
    note: "Above this many tokens, shortly before the cache of the model expires",
  },
  updates: {
    kind: "option",
    key: "updates",
    text: "Updates",
    values: ["automatic", "tell", "off"],
    default: "automatic",
    note: "automatic installs a new version for the next launch. tell only names it",
  },
} as const satisfies Record<string, Setting>;

const RETIRED = new Map([["details", "Ctrl+O shows the details"]]);

export const retiredNote = (name: string) => RETIRED.get(name.toLowerCase());

export type SettingName = keyof typeof SETTINGS;
type NamesOf<Kind> = {
  [Name in SettingName]: (typeof SETTINGS)[Name] extends { kind: Kind } ? Name : never;
}[SettingName];
export type SwitchName = NamesOf<"switch">;
export type ModelName = NamesOf<"model">;
export type TokensName = NamesOf<"tokens">;
export type OptionName = NamesOf<"option">;
export type OptionValue<Name extends OptionName = OptionName> = (typeof SETTINGS)[Name]["values"][number];

export const settingNames = Object.keys(SETTINGS) as SettingName[];

export type NamedSetting = {
  [Name in SettingName]: { name: Name; kind: (typeof SETTINGS)[Name]["kind"] };
}[SettingName];

export const named = (name: SettingName) => ({ name, kind: SETTINGS[name].kind }) as NamedSetting;
