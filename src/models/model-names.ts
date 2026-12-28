import { type ModelChoice, modelKey } from "~/config/settings.ts";
import type { JudgeSource } from "~/models/judge-models.ts";

export function modelNames({ catalog: { models }, judgeTable }: JudgeSource) {
  function nameOf(choice: ModelChoice) {
    const { provider, modelId } = choice;
    const listed = judgeTable.find((one) => modelKey(one) === modelKey(choice));
    if (listed) return listed.shortName;
    const model = models.getModel(provider, modelId) ?? models.getModelOfType("classifier", provider, modelId);
    return model?.name ?? modelId;
  }
  return (choice: ModelChoice) => `${nameOf(choice)} · ${models.getProvider(choice.provider)?.name ?? choice.provider}`;
}
