import { spelled } from "~/config/name.ts";
import { type ModelChoice, modelKey, type Settings } from "~/config/settings.ts";
import type { Terminal } from "~/console/terminal.ts";
import type { Catalog } from "~/models/catalog.ts";
import { modelOptions } from "~/models/model-options.ts";
import { thinkingFor } from "~/models/thinking.ts";

export const NONE_CONNECTED = `No model is connected yet. Run ${spelled("providers")} to connect one.`;

export type ModelChooser = { catalog: Catalog; settings: Settings; terminal: Terminal; defaultModel: ModelChoice };

type Asked = { title?: string; about?: string; isKept?: boolean; isQuiet?: boolean };

export async function chooseDefaultModel(chooser: ModelChooser, asked: Asked = {}) {
  const { title = "Default model", about, isKept = false, isQuiet = false } = asked;
  const { settings, terminal } = chooser;
  const models = await listModels(chooser);
  if (models.length === 0) {
    const reason = await noModels(chooser.catalog);
    return reason ? terminal.note(reason) : undefined;
  }
  const options = modelOptions(models).map((option, at) => ({
    ...option,
    tag: models[at]!.current ? "current" : undefined,
  }));
  const current = models.find((model) => model.current)?.key;
  const chosen =
    isKept && current !== undefined
      ? await terminal.chooseOrFirst(title, options, { about, keeps: current })
      : await terminal.chooseAbout(title, options, { about, initialValue: current });
  const { choice } = models.find((model) => model.key === chosen)!;
  await settings.saveModel(choice);
  if (!isQuiet) terminal.note(`Default model: ${chosen}`);
  return choice;
}

export async function noModels(catalog: Catalog) {
  if ((await catalog.connectedIds()).size > 0) return undefined;
  return NONE_CONNECTED;
}

export async function listModels({ catalog, settings, defaultModel }: Omit<ModelChooser, "terminal">) {
  const current = (await settings.savedModel()) ?? defaultModel;
  const saved = await settings.thinkingLevels();
  return (await catalog.availableModels()).map((model) => {
    const choice = { provider: model.provider, modelId: model.id };
    const providerName = catalog.models.getProvider(model.provider)?.name ?? model.provider;
    return {
      key: modelKey(choice),
      name: model.name,
      providerName,
      label: `${providerName}: ${model.name}`,
      current: model.provider === current.provider && model.id === current.modelId,
      choice,
      thinking: thinkingFor(catalog, choice, saved).chosen,
    };
  });
}
