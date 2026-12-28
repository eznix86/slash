import type { App } from "~/app.ts";
import { screenChanges } from "~/commands/screen-changes.ts";
import { sayFailure } from "~/commands/say-failure.ts";
import type { Action } from "~/commands/command-line/action.ts";
import {
  amountIn,
  askDefaultModel,
  defaultModelOf,
  screenValue,
  settingRows,
  setFromText,
  shownSetting,
  thinkingOfDefault,
  tokensIn,
} from "~/commands/settings/setting-values.ts";
import { showSandbox } from "~/commands/sandbox/sandbox.ts";
import { searchLines, showSearch } from "~/commands/settings/search-services.ts";
import type { SettingWords } from "~/commands/command-line/words.ts";
import {
  type Group,
  GROUPS,
  named,
  type ModelName,
  retiredNote,
  type SettingName,
  settingNamed,
  SETTINGS,
  type SwitchName,
} from "~/config/setting-table.ts";
import { openAllowed } from "~/config/allowed.ts";
import { spelled } from "~/config/name.ts";
import { type ModelChoice, modelKey } from "~/config/settings.ts";
import type { SettingRow, SettingsAnswer } from "~/console/prompts/settings-list.ts";
import { clean } from "~/console/rendering/clean.ts";
import { chooseDefaultModel, listModels } from "~/models/choose-default.ts";
import { chooseThinking } from "~/models/choose-thinking.ts";
import { describePlace, type Place } from "~/sessions/place.ts";
import { modelNames } from "~/models/model-names.ts";
import { modelOptions } from "~/models/model-options.ts";
import { chooseInspector } from "~/auth/choose-inspector.ts";
import { chooseJudge } from "~/auth/choose-judge.ts";
import { thinkingFor } from "~/models/thinking.ts";
import { Interrupted } from "~/support/interrupt.ts";
import { messageOf } from "~/support/message-of.ts";

const SAME = { value: "", label: "Same as the conversation" };

const MODEL_TITLES = {
  model: "Default model",
  "explore-model": "Explore model",
  "worker-model": "Worker model",
  "summary-model": "Summary model",
} satisfies Record<ModelName, string>;

const REMOVE_TITLE = "Always allowed in every project. Enter removes one";

type RowName = SettingName | "allowed";

export async function settingsCommand(app: App, { setting, place: kind }: Extract<Action, { kind: "settings" }>) {
  const retired = setting && retiredNote(setting.name);
  if (retired) return app.terminal.note(retired);
  if (setting?.value !== undefined) {
    const { name, value } = await setFromText(app, setting.name, setting.value);
    await followMotion(app);
    return app.terminal.note(`${name}: ${clean(value)}`);
  }
  if (setting && settingNamed(setting.name) === "web-search") {
    for (const line of await searchLines(app)) process.stdout.write(`${line}\n`);
    return;
  }
  if (!setting && app.terminal.opensScreens) {
    const place = kind && (await describePlace(kind, process.cwd(), app.home));
    return void (await showSettings(app, undefined, place));
  }
  if (!setting) await askDefaultModel(app);
  const rows = setting ? [await shownSetting(app, setting.name)] : await settingRows(app);
  for (const { name, value } of rows) process.stdout.write(`${name}\t${clean(value)}\n`);
  if (!setting) app.terminal.insteadOfList(`Change one with ${spelled("settings")} <name> <value>`);
}

async function followMotion({ settings, terminal }: App) {
  terminal.setMotion(await settings.isOn("motion"));
}

export async function settingInChat(app: App, { name, value }: SettingWords, chatModel: ModelChoice) {
  const retired = retiredNote(name);
  if (retired) return app.terminal.note(retired);
  try {
    if (value === undefined && settingNamed(name) === "web-search") {
      return app.terminal.note((await searchLines(app)).join("\n").replaceAll("\t", " · "));
    }
    if (value === undefined) {
      const row = await shownSetting(app, name);
      return app.terminal.note(`${row.name}: ${clean(row.value)}`);
    }
    const before = await settingRows(app);
    const row = await setFromText(app, name, value);
    await followMotion(app);
    app.terminal.note(`${row.name}: ${clean(row.value)}`);
    if (row.name === "thinking") await followThinking(app, await defaultModelOf(app), chatModel);
    await noteWhatCounts(app, chatModel, changedSince(before, await settingRows(app)));
  } catch (error) {
    sayFailure(app.terminal, error);
  }
}

const folderPlace = ({ home }: App) => describePlace("folder", process.cwd(), home);

const allowedOf = ({ home }: App) => openAllowed(home.allowedFile, home.allowedLockFile);

type ScreenRow = SettingRow<RowName> & { group: Group };

async function screenRows(app: App): Promise<SettingRow<RowName>[]> {
  const settings = await settingRows(app);
  const nameOf = modelNames(app);
  const rows: ScreenRow[] = await Promise.all(
    settings.map(async (row) => {
      const value = await screenValue(app, row, nameOf);
      const kind = row.name === "sandbox" ? ("choice" as const) : row.kind;
      return { ...row, kind, group: SETTINGS[row.name].group, value };
    }),
  );
  const count = (await allowedOf(app).list()).length;
  if (count > 0) {
    const value = `${count} ${count === 1 ? "entry" : "entries"}`;
    const note = "What you answered g to: commands, sites and files";
    rows.push({ kind: "choice", name: "allowed", text: "Always allowed", value, note, group: "Safety" });
  }
  return rows.sort((left, right) => GROUPS.indexOf(left.group) - GROUPS.indexOf(right.group));
}

async function removeAllowed(app: App) {
  const allowed = allowedOf(app);
  const listed = await allowed.list();
  const options = listed.map(({ key, covers }) => ({ value: key, label: clean(covers) }));
  await allowed.remove(await app.terminal.choose(REMOVE_TITLE, options));
}

export async function showSettings(app: App, chatModel?: ModelChoice, place?: Place) {
  await askDefaultModel(app);
  const before = await settingRows(app);
  let rows = await screenRows(app);
  let at: RowName = "chat";
  let problem: string | undefined;
  const changes = screenChanges();

  function toggle(name: RowName) {
    changes.add(
      async () => {
        const setting = name === "allowed" ? undefined : named(name);
        if (setting?.kind === "switch") await flip(app, setting.name);
        rows = await screenRows(app);
        problem = undefined;
      },
      (error) => (problem = messageOf(error)),
    );
  }

  for (;;) {
    const source = { rows: () => rows, problem: () => problem, toggle };
    const answer: SettingsAnswer<RowName> = await app.terminal.editSettings(source, at, changes.paintWith);
    await changes.close();
    if (answer.kind === "closed" && problem !== undefined) throw new Error(problem);
    if (answer.kind === "closed") break;
    at = answer.name;
    try {
      if (at === "allowed") await removeAllowed(app);
      else if (at === "sandbox") await showSandbox(app, place ?? (await folderPlace(app)));
      else await openChoice(app, at, chatModel);
    } catch (error) {
      if (error instanceof Interrupted) problem = undefined;
      else problem = messageOf(error);
    }
    rows = await screenRows(app);
  }
  return changedSince(before, await settingRows(app));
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
  if (name === "motion") await followMotion(app);
}

async function openChoice(app: App, name: SettingName, chatModel: ModelChoice | undefined) {
  const setting = named(name);
  switch (setting.kind) {
    case "switch":
      return;
    case "search":
      return showSearch(app);
    case "model":
      return chooseModel(app, setting.name, chatModel);
    case "judge":
      return app.settings.saveJudge(
        await (setting.name === "judge-model" ? chooseJudge(app) : chooseInspector(app)),
        setting.name,
      );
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
  const current = saved ? modelKey(saved) : SAME.value;
  const options = [SAME, ...modelOptions(models)];
  const chosen = await app.terminal.choose(MODEL_TITLES[name], options, current);
  await app.settings.saveModelOf(name, models.find(({ key }) => key === chosen)?.choice ?? null);
}

export async function followThinking(app: App, model: ModelChoice, chatModel: ModelChoice | undefined) {
  if (!chatModel || modelKey(chatModel) !== modelKey(model)) return;
  const level = thinkingFor(app.catalog, model, await app.settings.thinkingLevels()).chosen;
  if (level) await app.terminal.chooseThinking(level);
}
