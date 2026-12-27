import type { Api, ClassifierApi, ClassifierModel, Model } from "@earendil-works/pi-ai";
import { type ModelChoice, modelKey, type Settings } from "~/config/settings.ts";
import type { Catalog } from "~/models/catalog.ts";

export type JudgingModel =
  { kind: "classifier"; model: ClassifierModel<ClassifierApi> } | { kind: "chat"; model: Model<Api> };

export type JudgeChoice = JudgingModel | { kind: "unusable"; name: string } | { kind: "none" } | { kind: "ask" };

export type TestedClassifier = ModelChoice & { listedAs: string; shortName: string };

export const TESTED_CLASSIFIERS: readonly TestedClassifier[] = [
  { provider: "openrouter", modelId: "typesafe/jev-1.16", listedAs: "typesafe/jev-1.16", shortName: "jev 1.16" },
  { provider: "typesafe", modelId: "jev-1.16.0", listedAs: "jev-latest", shortName: "jev 1.16" },
];

const SMALL_FAMILIES = [/haiku/, /luna/, /flash-lite/, /nano/, /\bmini\b/];

function classifierOf({ models }: Catalog, { provider, modelId }: ModelChoice, all: readonly TestedClassifier[]) {
  const tested = all.find((one) => one.provider === provider && one.modelId === modelId);
  const model = models.getModelOfType("classifier", provider, tested?.listedAs ?? modelId);
  return model && { ...model, id: modelId, ...(tested && tested.listedAs !== modelId ? { name: modelId } : {}) };
}

export type JudgeSource = { catalog: Catalog; testedClassifiers: readonly TestedClassifier[] };

export async function judgeModels({ catalog, testedClassifiers }: JudgeSource) {
  const chat = await catalog.availableModels();
  const connected = [...(await catalog.connectedIds())];
  const classifiers = await Promise.all(connected.map((id) => catalog.models.getAvailableOfType("classifier", id)));
  const pinned = testedClassifiers
    .filter(({ provider, modelId, listedAs }) => modelId !== listedAs && connected.includes(provider))
    .flatMap((one) => classifierOf(catalog, one, testedClassifiers) ?? []);
  return [...pinned, ...classifiers.flat(), ...chat].map(({ provider, id, name }) => ({
    key: modelKey({ provider, modelId: id }),
    label: `${catalog.models.getProvider(provider)?.name}: ${name}`,
    choice: { provider, modelId: id },
  }));
}

async function smallModel(catalog: Catalog, provider: string) {
  const models = (await catalog.models.getAvailable(provider)).filter(({ id }) => !/^~|healthcare/.test(id));
  for (const family of SMALL_FAMILIES) {
    const [newest] = models
      .filter(({ id }) => family.test(id))
      .sort((left, right) => right.id.localeCompare(left.id, "en", { numeric: true }));
    if (newest) return newest;
  }
  return undefined;
}

export async function judgeOf(source: JudgeSource, provider: string): Promise<JudgingModel | undefined> {
  const { catalog, testedClassifiers } = source;
  if (catalog.isLocal(provider) || !(await catalog.connectedIds()).has(provider)) return undefined;
  for (const tested of testedClassifiers.filter((one) => one.provider === provider)) {
    const classifier = classifierOf(catalog, tested, testedClassifiers);
    if (classifier) return { kind: "classifier", model: classifier };
  }
  const model = await smallModel(catalog, provider);
  return model && { kind: "chat", model };
}

async function savedModelJudge({ catalog, testedClassifiers }: JudgeSource, saved: ModelChoice): Promise<JudgeChoice> {
  const unusable = { kind: "unusable", name: saved.modelId } as const;
  if (!(await catalog.connectedIds()).has(saved.provider)) return unusable;
  const classifier = classifierOf(catalog, saved, testedClassifiers);
  if (classifier) return { kind: "classifier", model: classifier };
  if (catalog.isLocal(saved.provider)) await catalog.load(saved);
  const model = catalog.models.getModel(saved.provider, saved.modelId);
  return model ? { kind: "chat", model } : unusable;
}

export async function chosenJudge(
  source: JudgeSource & { settings: Settings },
  provider: string,
): Promise<JudgeChoice> {
  const saved = await source.settings.savedJudge();
  if (saved === "ask") return { kind: "ask" };
  if (typeof saved === "object") return savedModelJudge(source, saved);
  return (await judgeOf(source, provider)) ?? { kind: "none" };
}
