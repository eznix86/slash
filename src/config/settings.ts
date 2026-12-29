import { rename, writeFile } from "node:fs/promises";
import { shownPath } from "~/config/home.ts";
import { spelled } from "~/config/name.ts";
import {
  type JudgeName,
  type ModelName,
  type OptionName,
  type OptionValue,
  type Setting,
  type SettingName,
  settingNames,
  SETTINGS,
  type SwitchName,
  type TokensName,
} from "~/config/setting-table.ts";
import { readStoredJson } from "~/config/stored-json.ts";
import { isRecord } from "~/support/guards.ts";
import { waitForLock } from "~/support/lock.ts";

export const FEWEST_TOKENS = 20_000;

export type ModelChoice = { provider: string; modelId: string };

export type JudgeSetting = ModelChoice | "ask" | "automatic";

export type Settings = ReturnType<typeof settingsIn>;

type ValueOf = {
  switch: boolean;
  model: ModelChoice;
  judge: JudgeSetting;
  thinking: Record<string, string>;
  amount: number;
  tokens: number | "off";
  option: OptionValue;
  search: string[];
};

type Entry = (typeof SETTINGS)[keyof typeof SETTINGS];

export type SetupState = "started" | "done";

type Stored = { [One in Entry as One["key"]]?: ValueOf[One["kind"]] | null } & {
  subagentModel?: unknown;
  setup?: unknown;
};

const IS_VALID = {
  switch: (value) => typeof value === "boolean",
  model: isModelChoice,
  judge: (value) => value === "ask" || value === "automatic" || isModelChoice(value),
  thinking: isLevels,
  amount: isAmount,
  tokens: isTokens,
  search: (value) => Array.isArray(value) && value.every((id) => typeof id === "string"),
  option: (value, setting) => setting.kind === "option" && setting.values.some((one) => one === value),
} satisfies Record<Setting["kind"], (value: unknown, setting: Setting) => boolean>;

export const modelKey = ({ provider, modelId }: ModelChoice) => `${provider}/${modelId}`;

export function openSettings(path: string, lockPath: string) {
  const replacing = (name: SettingName) => settingsIn(path, lockPath, name);
  return { ...settingsIn(path, lockPath), replacing };
}

function settingsIn(path: string, lockPath: string, replaced?: SettingName) {
  async function load(): Promise<Stored | undefined> {
    const stored = await readStoredJson(path, {
      isValid: isRecord,
      remedy: `Delete it, then choose a model with ${spelled("models")}.`,
    });
    if (stored && replaced && wrongValueIn(stored, [replaced])) delete stored[SETTINGS[replaced].key];
    if (stored) refuseWrongValues(stored, path);
    return stored;
  }

  let saving = Promise.resolve();
  async function write(change: (stored: Stored) => Stored) {
    using _lock = await waitForLock(lockPath);
    const before = (await load()) ?? {};
    const stored = { ...before, ...change(before) };
    const temporary = `${path}.${process.pid}.tmp`;
    await writeFile(temporary, JSON.stringify(stored, null, 2), { mode: 0o600 });
    await rename(temporary, path);
  }
  function save(change: (stored: Stored) => Stored) {
    const saved = saving.then(() => write(change));
    saving = saved.catch(() => {});
    return saved;
  }

  async function isOn(name: SwitchName) {
    return (await load())?.[SETTINGS[name].key] ?? SETTINGS[name].default;
  }
  async function savedChoiceOf(name: ModelName) {
    const stored = await load();
    if (!stored) return undefined;
    const isShared = name === "explore-model" || name === "worker-model";
    const own = stored[SETTINGS[name].key];
    return own === undefined && isShared && isModelChoice(stored.subagentModel) ? stored.subagentModel : own;
  }
  const savedModelOf = async (name: ModelName) => (await savedChoiceOf(name)) ?? undefined;
  async function setupState(): Promise<SetupState | undefined> {
    const state = (await load())?.setup;
    return state === "started" || state === "done" ? state : undefined;
  }
  const setOn = (name: SwitchName, on: boolean) => save(() => ({ [SETTINGS[name].key]: on }));
  const saveModelOf = (name: ModelName, model: ModelChoice | null) => save(() => ({ [SETTINGS[name].key]: model }));

  async function savedJudge(name: JudgeName = "judge-model") {
    return (await load())?.[SETTINGS[name].key] ?? undefined;
  }
  const saveJudge = (judge: JudgeSetting, name: JudgeName = "judge-model") =>
    save(() => ({ [SETTINGS[name].key]: judge }));

  async function optionOf<Name extends OptionName>(name: Name) {
    return ((await load())?.[SETTINGS[name].key] ?? SETTINGS[name].default) as OptionValue<Name>;
  }

  async function savedOption(name: OptionName) {
    return (await load())?.[SETTINGS[name].key] ?? undefined;
  }

  async function searchOff() {
    return (await load())?.webSearchOff ?? [];
  }
  function turnSearch(id: string, on: boolean, every: readonly string[]) {
    return save(({ webSearchOff }) => {
      const others = (webSearchOff ?? []).filter((one) => one !== id);
      const off = on ? others : [...others, id];
      if (every.every((one) => off.includes(one))) {
        throw new Error("At least one search service stays on. Turn on another one first.");
      }
      return { webSearchOff: off };
    });
  }

  return {
    searchOff,
    turnSearch,
    isOn,
    setOn,
    optionOf,
    savedOption,
    updates: () => optionOf("updates"),
    saveOption: (name: OptionName, value: OptionValue) => save(() => ({ [SETTINGS[name].key]: value })),
    savedChoiceOf,
    savedModelOf,
    saveModelOf,
    setupState,
    saveSetup: (setup: SetupState) => save(() => ({ setup })),
    savedJudge,
    saveJudge,
    savedModel: () => savedModelOf("model"),
    async costLimit() {
      return (await load())?.answerCostLimit ?? undefined;
    },
    async compactAt() {
      const stored = (await load())?.compactAt;
      return typeof stored === "number" ? stored : undefined;
    },
    async compactWhenIdle() {
      return (await load())?.compactWhenIdle ?? SETTINGS["compact-idle"].default;
    },
    saveTokens: (name: TokensName, tokens: number | "off" | null) => save(() => ({ [SETTINGS[name].key]: tokens })),
    saveCostLimit: (dollars: number | null) => save(() => ({ [SETTINGS["cost-limit"].key]: dollars })),
    async thinkingLevels() {
      return (await load())?.thinking ?? {};
    },
    saveModel: (model: ModelChoice) => saveModelOf("model", model),
    saveThinking: (model: ModelChoice, level: string) =>
      save(({ thinking }) => ({ thinking: { ...thinking, [modelKey(model)]: level } })),
  };
}

function wrongValueIn(stored: Record<string, unknown>, names: readonly SettingName[]) {
  return names.find((name) => {
    const setting: Setting = SETTINGS[name];
    const { key, kind } = setting;
    return stored[key] != null && !IS_VALID[kind](stored[key], setting);
  });
}

function refuseWrongValues(stored: Record<string, unknown>, path: string): asserts stored is Stored {
  const wrong = wrongValueIn(stored, settingNames);
  if (!wrong) return;
  const repair = `${spelled("settings")} ${wrong} ${replacementOf(wrong)}`;
  const reason = `the value of "${SETTINGS[wrong].key}" is wrong`;
  throw new Error(`${shownPath(path)} is damaged: ${reason}. Run ${repair} to replace it, or fix that key.`);
}

function replacementOf(name: SettingName) {
  const setting: Setting = SETTINGS[name];
  switch (setting.kind) {
    case "switch":
      return setting.default ? "on" : "off";
    case "model":
      return setting.default === "builtIn" ? "<model>" : setting.default;
    case "judge":
      return setting.default;
    case "search":
      return "<service> on";
    case "thinking":
      return "<level>";
    case "amount":
      return "off";
    case "tokens":
      return "default";
    case "option":
      return setting.default;
    default:
      return setting satisfies never;
  }
}

function isAmount(value: unknown) {
  return typeof value === "number" && value > 0 && Number.isFinite(value);
}

function isTokens(value: unknown) {
  return value === "off" || (typeof value === "number" && Number.isSafeInteger(value) && value >= FEWEST_TOKENS);
}

function isLevels(value: unknown) {
  return isRecord(value) && Object.values(value).every((level) => typeof level === "string");
}

function isModelChoice(value: unknown): value is ModelChoice {
  return isRecord(value) && typeof value.provider === "string" && typeof value.modelId === "string";
}
