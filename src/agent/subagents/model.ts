import type { ModelThinkingLevel } from "@earendil-works/pi-ai";
import { findModel } from "~/agent/model-for-run.ts";
import type { Kind } from "~/agent/subagents/kinds.ts";
import { closeModels } from "~/agent/model-search.ts";
import { COMMAND_NAME, spelled } from "~/config/name.ts";
import { type ModelChoice, modelKey, type Settings } from "~/config/settings.ts";
import type { Catalog } from "~/models/catalog.ts";
import { thinkingFor } from "~/models/thinking.ts";
import { MODELS_TOOL } from "~/console/components/tool-words.ts";
import { messageOf } from "~/support/message-of.ts";

export type RequestedModel = { model: ModelChoice; thinking: ModelThinkingLevel | null };

const MOST_NAMED = 10;

export type ModelRequest = (name: string) => Promise<RequestedModel>;

export function requestedModels({ catalog, settings }: { catalog: Catalog; settings: Settings }): ModelRequest {
  async function named(name: string): Promise<ModelChoice> {
    const available = await catalog.availableModels();
    const listed = available.filter((model) => model.name.toLowerCase() === name.toLowerCase());
    if (listed.length === 1) return { provider: listed[0]!.provider, modelId: listed[0]!.id };
    try {
      return await findModel(catalog, name, (await settings.savedModel())?.provider);
    } catch (error) {
      const reason = messageOf(error).replace(/\.?$/, ".");
      const near = closeModels(available, name, MOST_NAMED)
        .map((model) => `${model.provider}/${model.id}`)
        .filter((key) => !reason.includes(key));
      const like = near.length > 0 ? ` Connected models like it: ${near.join(", ")}.` : "";
      throw new Error(`${reason}${like} Search with ${MODELS_TOOL}.`, { cause: error });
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

export type SubagentDefault = (kind: Kind) => Promise<RequestedModel | undefined>;

type Saved = { settings: Settings; requested: ModelRequest };

export function subagentDefault({ settings, requested }: Saved): SubagentDefault {
  return async (kind) => {
    const saved = await settings.savedModelOf(`${kind}-model`);
    if (!saved) return undefined;
    try {
      return await requested(modelKey(saved));
    } catch (error) {
      const reason = messageOf(error);
      throw new Error(`The ${kind} model of ${COMMAND_NAME} settings cannot be used: ${reason}`, { cause: error });
    }
  };
}

export type SummaryDefault = (main: ModelChoice) => Promise<RequestedModel | undefined>;

export function summaryDefault({ settings, requested }: Saved): SummaryDefault {
  return async (main) => {
    const saved = await settings.savedModelOf("summary-model");
    if (!saved || modelKey(saved) === modelKey(main)) return undefined;
    return requested(modelKey(saved));
  };
}
