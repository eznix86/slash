import type { App } from "~/app.ts";
import { changeSearch, searchSummary } from "~/commands/settings/search-services.ts";
import {
  named,
  type OptionName,
  type SettingName,
  settingNamed,
  settingNames,
  SETTINGS,
  type Setting,
  type TokensName,
} from "~/config/setting-table.ts";
import { FEWEST_TOKENS, type ModelChoice, modelKey } from "~/config/settings.ts";
import { spelled } from "~/config/name.ts";
import type { SettingRow } from "~/console/prompts/settings-list.ts";
import { listModels } from "~/models/choose-default.ts";
import { shownJudge } from "~/auth/choose-judge.ts";
import { judgeModels } from "~/models/judge-models.ts";
import type { modelNames } from "~/models/model-names.ts";
import { thinkingFor } from "~/models/thinking.ts";
import { compactCount, dollars } from "~/console/measurements.ts";

type Listed = { key: string; choice: ModelChoice };

const UNITS: Record<string, number> = { "": 1, k: 1000, m: 1_000_000 };

function offeredSettings({ notifies }: App) {
  return settingNames.filter((name) => notifies || !("needsNotifier" in SETTINGS[name]));
}

export async function defaultModelOf({ settings, defaultModel }: App) {
  return (await settings.savedModel()) ?? defaultModel;
}

export async function askDefaultModel(app: App) {
  const { provider } = await defaultModelOf(app);
  if (app.catalog.isLocal(provider)) await app.catalog.refresh(provider);
}

export async function thinkingOfDefault(app: App) {
  const model = await defaultModelOf(app);
  return { model, ...thinkingFor(app.catalog, model, await app.settings.thinkingLevels()) };
}

export async function settingRows(app: App): Promise<SettingRow<SettingName>[]> {
  return Promise.all(offeredSettings(app).map((name) => rowOf(app, name)));
}

async function rowOf(app: App, name: SettingName): Promise<SettingRow<SettingName>> {
  const setting: Setting = SETTINGS[name];
  const { text, note } = setting;
  const kind = setting.kind === "switch" ? "switch" : "choice";
  return { kind, name, text, note, value: await valueOf(app, name) };
}

const SAME_AS_CONVERSATION = "same as the conversation";

type ModelNames = ReturnType<typeof modelNames>;

export async function screenValue(app: App, { name, value }: SettingRow<SettingName>, nameOf: ModelNames) {
  const setting = named(name);
  switch (setting.kind) {
    case "model": {
      const unset = SETTINGS[setting.name].default === "builtIn" ? app.defaultModel : undefined;
      const choice = (await app.settings.savedModelOf(setting.name)) ?? unset;
      return choice ? nameOf(choice) : SAME_AS_CONVERSATION;
    }
    case "judge": {
      const judge = await app.settings.savedJudge(setting.name);
      return typeof judge === "object" ? nameOf(judge) : value;
    }
    default:
      return value;
  }
}

async function valueOf(app: App, name: SettingName) {
  const setting = named(name);
  switch (setting.kind) {
    case "switch":
      return (await app.settings.isOn(setting.name)) ? "on" : "off";
    case "model": {
      const saved = await app.settings.savedModelOf(setting.name);
      if (saved) return modelKey(saved);
      const unset = SETTINGS[setting.name].default;
      return unset === "builtIn" ? modelKey(app.defaultModel) : unset;
    }
    case "search":
      return searchSummary(app);
    case "judge":
      return shownJudge((await app.settings.savedJudge(setting.name)) ?? SETTINGS[setting.name].default);
    case "thinking":
      return (await thinkingOfDefault(app)).inEffect ?? "none";
    case "amount": {
      const limit = await app.settings.costLimit();
      return limit === undefined ? "off" : dollars(limit);
    }
    case "option":
      return app.settings.optionOf(setting.name);
    case "tokens": {
      const stored = await storedTokens(app, setting.name);
      if (stored === undefined) return "default";
      return stored === "off" ? "off" : compactCount(stored);
    }
  }
}

function offeredNamed(app: App, typed: string) {
  const offered = offeredSettings(app);
  const name = offered.find((one) => one === settingNamed(typed));
  if (!name) throw new Error(`No setting ${typed}. The settings are ${offered.join(", ")}.`);
  return name;
}

export async function shownSetting(app: App, typed: string) {
  const name = offeredNamed(app, typed);
  if (name === "thinking") await askDefaultModel(app);
  return rowOf(app, name);
}

export async function setFromText(given: App, typed: string, value: string) {
  const name = offeredNamed(given, typed);
  const app = { ...given, settings: { ...given.settings, ...given.settings.replacing(name) } };
  const setting = named(name);
  switch (setting.kind) {
    case "switch":
      if (value !== "on" && value !== "off") throw new Error(`${name} is on or off, not ${value}.`);
      await app.settings.setOn(setting.name, value === "on");
      break;
    case "model": {
      const unset = SETTINGS[setting.name].default;
      const isUnset = unset !== "builtIn" && value === unset;
      await app.settings.saveModelOf(setting.name, isUnset ? null : connectedModel(await listModels(app), value));
      break;
    }
    case "search":
      await changeSearch(app, value);
      break;
    case "judge": {
      const isWord = value === "ask" || value === "automatic";
      const named = setting.name === "judge-model" ? judgeNamed : chatNamed;
      await app.settings.saveJudge(isWord ? value : await named(app, value), setting.name);
      break;
    }
    case "thinking":
      await askDefaultModel(app);
      await setThinking(app, value);
      break;
    case "amount":
      await app.settings.saveCostLimit(amountIn(name, value));
      break;
    case "tokens":
      await app.settings.saveTokens(setting.name, tokensIn(setting.name, value));
      break;
    case "option":
      await app.settings.saveOption(setting.name, optionIn(setting.name, value));
      break;
    default:
      setting satisfies never;
  }
  return rowOf(app, name);
}

const chatNamed = async (app: App, value: string) => connectedModel(await listModels(app), value);

async function judgeNamed(app: App, value: string) {
  const models = await judgeModels(app);
  const [id = "", modelId] = value.split("/");
  const provider = app.catalog.models.getProvider(id);
  const isListed = models.some(({ key, choice }) => key === value || choice.modelId === value);
  if (!isListed && modelId && provider && !(await app.catalog.connectedIds()).has(id)) {
    throw new Error(`${provider.name} is not connected. Run ${spelled("providers")} to connect it.`);
  }
  return connectedModel(models, value);
}

function connectedModel(models: Listed[], value: string): ModelChoice {
  const matches = models.filter(({ key, choice }) => key === value || choice.modelId === value);
  const exact = matches.find(({ key }) => key === value) ?? (matches.length === 1 ? matches[0] : undefined);
  if (exact) return exact.choice;
  if (matches.length > 1) {
    throw new Error(`The model ${value} is ambiguous. Use one of: ${matches.map(({ key }) => key).join(", ")}`);
  }
  const keys = models.map(({ key }) => key).join(", ");
  const next = keys ? `The connected models are ${keys}.` : `Run ${spelled("providers")}.`;
  throw new Error(`No connected model ${value}. ${next}`);
}

async function setThinking(app: App, value: string) {
  const { model, levels } = await thinkingOfDefault(app);
  if (levels.length < 2) throw new Error(`${modelKey(model)} has no thinking levels.`);
  if (!levels.some((level) => level === value)) {
    throw new Error(`The thinking level of ${modelKey(model)} is one of ${levels.join(", ")}, not ${value}.`);
  }
  await app.settings.saveThinking(model, value);
}

function storedTokens({ settings }: App, name: TokensName) {
  switch (name) {
    case "compact-at":
      return settings.compactAt();
    case "compact-idle":
      return settings.compactWhenIdle();
    default:
      return name satisfies never;
  }
}

function optionIn(name: OptionName, value: string) {
  const { values } = SETTINGS[name];
  const chosen = values.find((one) => one === value);
  if (chosen) return chosen;
  throw new Error(`${name} is one of ${values.join(", ")}, not ${value}.`);
}

export function tokensIn(name: TokensName, value: string) {
  const setting: Setting = SETTINGS[name];
  const turnsOff = setting.kind === "tokens" && setting.turnsOff === true;
  if (value === "default" || value === "") return null;
  if (value === "off" && turnsOff) return "off";
  const [, digits, unit = ""] = /^(\d+(?:\.\d+)?)([km])?$/i.exec(value) ?? [];
  const tokens = Math.round(Number(digits) * (UNITS[unit.toLowerCase()] ?? 1));
  if (!(tokens >= FEWEST_TOKENS) || !Number.isSafeInteger(tokens)) {
    const others = turnsOff ? "default or off" : "or default";
    const fewest = compactCount(FEWEST_TOKENS);
    throw new Error(`${name} is an amount of tokens from ${fewest}, such as 300K, ${others}, not ${value}.`);
  }
  return tokens;
}

export function amountIn(name: string, value: string) {
  if (value === "off" || value === "") return null;
  const amount = Number(value.replace(/^\$/, ""));
  if (!(amount >= 0.01) || !Number.isFinite(amount)) {
    throw new Error(`${name} is an amount in dollars, such as 2 or 0.50, or off, not ${value}.`);
  }
  return amount;
}
