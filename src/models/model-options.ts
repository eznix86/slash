import type { ModelChoice } from "~/config/settings.ts";

type Offered = { key: string; name: string; providerName: string; choice: ModelChoice };

const shownAs = ({ name, providerName }: Offered) => JSON.stringify([name, providerName]);

export function modelOptions(models: readonly Offered[]) {
  const alike = Map.groupBy(models, shownAs);
  return models.map((model) => {
    const { key, name, providerName, choice } = model;
    const hint = alike.get(shownAs(model))!.length > 1 ? `${providerName} · ${choice.modelId}` : providerName;
    return { value: key, label: name, hint, keepsHint: true };
  });
}
