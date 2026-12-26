import type { ModelThinkingLevel } from "@earendil-works/pi-ai";
import { findModel } from "~/agent/model-for-run.ts";
import { COMMAND_NAME, spelled } from "~/config/name.ts";
import { type ModelChoice, modelKey, type Settings } from "~/config/settings.ts";
import type { Catalog } from "~/models/catalog.ts";
import { thinkingFor } from "~/models/thinking.ts";
import { messageOf } from "~/support/message-of.ts";

export type RequestedModel = { model: ModelChoice; thinking: ModelThinkingLevel | null };

export type ModelRequest = (name: string) => Promise<RequestedModel>;

export function requestedModels({ catalog, settings }: { catalog: Catalog; settings: Settings }): ModelRequest {
  async function named(name: string): Promise<ModelChoice> {
    const available = await catalog.availableModels();
    const listed = available.filter((model) => model.name.toLowerCase() === name.toLowerCase());
    if (listed.length === 1) return { provider: listed[0]!.provider, modelId: listed[0]!.id };
    try {
      return await findModel(catalog, name, (await settings.savedModel())?.provider);
    } catch (error) {
      const keys = available.map((model) => `${model.provider}/${model.id}`).join(", ");
      throw new Error(`${messageOf(error)} Connected models: ${keys}`, { cause: error });
    }
  }

  return async (name) => {
    const model = await named(name);
    if (!(await catalog.connectedIds()).has(model.provider)) {
      throw new Error(`The model ${modelKey(model)} is not connected. Run ${spelled("providers")}.`);
    }
    await catalog.load(model);
    const thinking = thinkingFor(catalog, model, await settings.thinkingLevels()).chosen ?? null;
    catalog.think(model, thinking ?? undefined);
    return { model, thinking };
  };
}

export type SubagentDefault = () => Promise<RequestedModel | undefined>;

export function subagentDefault({
  settings,
  requested,
}: {
  settings: Settings;
  requested: ModelRequest;
}): SubagentDefault {
  return async () => {
    const saved = await settings.savedModelOf("subagent-model");
    if (!saved) return undefined;
    try {
      return await requested(modelKey(saved));
    } catch (error) {
      const reason = messageOf(error);
      throw new Error(`The subagent model of ${COMMAND_NAME} settings cannot be used: ${reason}`, { cause: error });
    }
  };
}
