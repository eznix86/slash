import type { App } from "~/app.ts";
import { screenChanges } from "~/commands/screen-changes.ts";
import { sayFailure } from "~/commands/say-failure.ts";
import type { Action } from "~/commands/command-line/action.ts";
import {
  amountIn,
  askDefaultModel,
  defaultModelOf,
  settingRows,
  setFromText,
  shownSetting,
  thinkingOfDefault,
  tokensIn,
} from "~/commands/settings/setting-values.ts";
import type { SettingWords } from "~/commands/command-line/words.ts";
import {
  named,
  type ModelName,
  retiredNote,
  type SettingName,
  SETTINGS,
  type SwitchName,
} from "~/config/setting-table.ts";
import { type ModelChoice, modelKey } from "~/config/settings.ts";
import type { SettingsAnswer } from "~/console/prompts/settings-list.ts";
import { clean } from "~/console/rendering/clean.ts";
import { chooseDefaultModel, listModels } from "~/models/choose-default.ts";
import { chooseThinking } from "~/models/choose-thinking.ts";
import { thinkingFor } from "~/models/thinking.ts";
import { Interrupted } from "~/support/interrupt.ts";
import { messageOf } from "~/support/message-of.ts";

const OF_THE_CONVERSATION = { value: "", label: "The model of the conversation" };

export async function settingsCommand(app: App, { setting }: Extract<Action, { kind: "settings" }>) {
  const retired = setting && retiredNote(setting.name);
  if (retired) return app.terminal.note(retired);
  if (setting?.value !== undefined) {
    const { name, value } = await setFromText(app, setting.name, setting.value);
    return app.terminal.note(`${name}: ${clean(value)}`);
  }
  if (!setting && app.terminal.opensScreens) return void (await showSettings(app));
  if (!setting) await askDefaultModel(app);
  const rows = setting ? [await shownSetting(app, setting.name)] : await settingRows(app);
  for (const { name, value } of rows) process.stdout.write(`${name}\t${clean(value)}\n`);
}

export async function settingInChat(app: App, { name, value }: SettingWords, chatModel: ModelChoice) {
  const retired = retiredNote(name);
  if (retired) return app.terminal.note(retired);
  try {
    if (value === undefined) {
      const row = await shownSetting(app, name);
      return app.terminal.note(`${row.name}: ${clean(row.value)}`);
    }
    const before = await settingRows(app);
    const row = await setFromText(app, name, value);
    app.terminal.note(`${row.name}: ${clean(row.value)}`);
    if (row.name === "thinking") await followThinking(app, await defaultModelOf(app), chatModel);
    await noteWhatCounts(app, chatModel, changedSince(before, await settingRows(app)));
  } catch (error) {
    sayFailure(app.terminal, error);
  }
}

export async function showSettings(app: App, chatModel?: ModelChoice) {
  await askDefaultModel(app);
  const before = await settingRows(app);
  let rows = before;
  let at: SettingName = "chat";
  let problem: string | undefined;
  const changes = screenChanges();

  function toggle(name: SettingName) {
    changes.add(
      async () => {
        const setting = named(name);
        if (setting.kind === "switch") await flip(app, setting.name);
        rows = await settingRows(app);
        problem = undefined;
      },
      (error) => (problem = messageOf(error)),
    );
  }

  for (;;) {
    const source = { rows: () => rows, problem: () => problem, toggle };
    const answer: SettingsAnswer<SettingName> = await app.terminal.editSettings(source, at, changes.paintWith);
    await changes.close();
    if (answer.kind === "closed" && problem !== undefined) throw new Error(problem);
    if (answer.kind === "closed") break;
    at = answer.name;
    try {
      await openChoice(app, at, chatModel);
    } catch (error) {
      if (error instanceof Interrupted) problem = undefined;
      else problem = messageOf(error);
    }
    rows = await settingRows(app);
  }
  return changedSince(before, rows);
}

function changedSince(before: Awaited<ReturnType<typeof settingRows>>, rows: typeof before) {
  return rows.filter((row) => before.find((old) => old.name === row.name)?.value !== row.value);
}

export async function noteWhatCounts(
  app: App,
  chatModel: ModelChoice,
  changed: Awaited<ReturnType<typeof showSettings>>,
) {
  if (changed.length === 0) return;
  const isOfThisChat = modelKey(await defaultModelOf(app)) === modelKey(chatModel);
  const waitsForRun = (name: SettingName) =>
    name === "chat" || name === "model" || (name === "thinking" && !isOfThisChat);
  const countsFrom = (name: SettingName) => (name === "updates" ? "chat" : waitsForRun(name) ? "run" : "now");
  const texts = (from: ReturnType<typeof countsFrom>) =>
    changed
      .filter(({ name }) => countsFrom(name) === from)
      .map(({ text }) => text)
      .join(", ");
  const [now, run, chat] = [texts("now"), texts("run"), texts("chat")];
  const parts = [
    now && `Counts now: ${now}`,
    run && `From the next run: ${run}`,
    chat && `From the next chat: ${chat}`,
  ];
  app.terminal.note(parts.filter(Boolean).join(" · "));
}

async function flip(app: App, name: SwitchName) {
  const { settings } = app;
  const on = !(await settings.isOn(name));
  await settings.setOn(name, on);
}

async function openChoice(app: App, name: SettingName, chatModel: ModelChoice | undefined) {
  const setting = named(name);
  switch (setting.kind) {
    case "switch":
      return;
    case "model":
      return chooseModel(app, setting.name, chatModel);
    case "thinking": {
      const { model, levels, name: modelName } = await thinkingOfDefault(app);
      if (levels.length < 2) return app.terminal.note(`${modelName} has no thinking levels`);
      await chooseThinking(app, model);
      return followThinking(app, model, chatModel);
    }
    case "amount": {
      const typed = await app.terminal.ask("Cost limit per answer in dollars, or off", { placeholder: "2" });
      return app.settings.saveCostLimit(amountIn(name, typed));
    }
    case "option": {
      const { text, values } = SETTINGS[setting.name];
      const options = values.map((value) => ({ value, label: value }));
      const current = await app.settings.optionOf(setting.name);
      const chosen = await app.terminal.choose(text, options, current);
      const value = values.find((one) => one === chosen);
      return value && app.settings.saveOption(setting.name, value);
    }
    case "tokens": {
      const { text } = SETTINGS[setting.name];
      const others = setting.name === "compact-idle" ? "default or off" : "or default";
      const question = `${text}: an amount of tokens, ${others}`;
      const typed = await app.terminal.ask(question, { placeholder: "300K" });
      return app.settings.saveTokens(setting.name, tokensIn(setting.name, typed));
    }
    default:
      return setting satisfies never;
  }
}

async function chooseModel(app: App, name: ModelName, chatModel: ModelChoice | undefined) {
  if (name === "model") {
    const chosen = await chooseDefaultModel(app);
    if (!chosen) return;
    await chooseThinking(app, chosen);
    return followThinking(app, chosen, chatModel);
  }
  const models = await listModels(app);
  const saved = await app.settings.savedModelOf(name);
  const current = saved ? modelKey(saved) : OF_THE_CONVERSATION.value;
  const options = [OF_THE_CONVERSATION, ...models.map(({ key, label }) => ({ value: key, label, hint: key }))];
  const chosen = await app.terminal.choose("Choose the model for subagents", options, current);
  await app.settings.saveModelOf(name, models.find(({ key }) => key === chosen)?.choice ?? null);
}

export async function followThinking(app: App, model: ModelChoice, chatModel: ModelChoice | undefined) {
  if (!chatModel || modelKey(chatModel) !== modelKey(model)) return;
  const level = thinkingFor(app.catalog, model, await app.settings.thinkingLevels()).chosen;
  if (level) await app.terminal.chooseThinking(level);
}
