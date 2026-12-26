import type { ModelThinkingLevel } from "@earendil-works/pi-ai";
import { getSupportedThinkingLevels } from "@earendil-works/pi-ai/models";
import { type ModelChoice, modelKey } from "~/config/settings.ts";
import type { Catalog } from "~/models/catalog.ts";

export function thinkingFor(catalog: Catalog, choice: ModelChoice, saved: Record<string, string>) {
  const model = catalog.models.getModel(choice.provider, choice.modelId);
  const levels: ModelThinkingLevel[] = model ? getSupportedThinkingLevels(model) : [];
  const chosen = levels.find((level) => level === saved[modelKey(choice)]);
  const byDefault = catalog.isLocal(choice.provider) ? levels.at(-1) : levels[0];
  return { name: model?.name ?? choice.modelId, levels, chosen, inEffect: chosen ?? byDefault };
}
