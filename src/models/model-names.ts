import type { Api, Model } from "@earendil-works/pi-ai";
import { type ModelChoice, modelKey } from "~/config/settings.ts";
import type { Catalog } from "~/models/catalog.ts";
import type { ListedJudge } from "~/models/judge-models.ts";

export type NameSource = { catalog: Catalog; judgeTable: readonly ListedJudge[] };

export function modelNames({ catalog, judgeTable }: NameSource, available: readonly Model<Api>[]) {
  const nameOf = (choice: ModelChoice) => {
    const listed = judgeTable.find((one) => modelKey(one) === modelKey(choice));
    return listed?.shortName ?? catalog.models.getModel(choice.provider, choice.modelId)?.name ?? choice.modelId;
  };
  const sharing = Map.groupBy(available, ({ provider, id }) => nameOf({ provider, modelId: id }));
  return (choice: ModelChoice) => {
    const name = nameOf(choice);
    const isShared = new Set(sharing.get(name)?.map(({ provider }) => provider)).size > 1;
    const provider = catalog.models.getProvider(choice.provider)?.name ?? choice.provider;
    return isShared ? `${name} · ${provider}` : name;
  };
}
