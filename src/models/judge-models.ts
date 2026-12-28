import type { Api, ClassifierApi, ClassifierModel, Model } from "@earendil-works/pi-ai";
import { type ModelChoice, modelKey, type Settings } from "~/config/settings.ts";
import type { Catalog } from "~/models/catalog.ts";

export type JudgingModel =
  { kind: "classifier"; model: ClassifierModel<ClassifierApi> } | { kind: "chat"; model: Model<Api> };

export type JudgeChoice = JudgingModel | { kind: "unusable"; name: string } | { kind: "none" } | { kind: "ask" };

export type ListedJudge = ModelChoice & { shortName: string; tested: boolean; recommended?: boolean } & (
    { kind: "classifier"; listedAs: string } | { kind: "chat" }
  );

export type OfferedJudge = { provider: string; needs: "key" | "login" };

const jev = { kind: "classifier", shortName: "jev 1.16", tested: true, recommended: true } as const;
const haiku = { kind: "chat", shortName: "Claude Haiku 5.5", tested: true } as const;
const luna = { kind: "chat", shortName: "GPT-6 Luna", tested: false } as const;
const flashLite = { kind: "chat", shortName: "Gemini 3.5 Flash Lite", tested: false } as const;

export const JUDGE_TABLE: readonly ListedJudge[] = [
  { provider: "typesafe", modelId: "jev-1.16.0", listedAs: "jev-latest", ...jev },
  { provider: "anthropic", modelId: "claude-haiku-5-5", ...haiku },
  { provider: "openai", modelId: "gpt-6-luna", ...luna },
  { provider: "openai", modelId: "gpt-5.4-nano", kind: "chat", shortName: "GPT-5.4 nano", tested: false },
  { provider: "openai-codex", modelId: "gpt-6-luna", ...luna },
  { provider: "google", modelId: "gemini-3.5-flash-lite", ...flashLite },
  { provider: "github-copilot", modelId: "claude-haiku-5.5", ...haiku },
  { provider: "github-copilot", modelId: "gpt-6-luna", ...luna },
  { provider: "openrouter", modelId: "typesafe/jev-1.16", listedAs: "typesafe/jev-1.16", ...jev },
  { provider: "openrouter", modelId: "anthropic/claude-haiku-5.5", ...haiku },
  { provider: "openrouter", modelId: "openai/gpt-6-luna", ...luna },
  { provider: "openrouter", modelId: "google/gemini-3.5-flash-lite", ...flashLite },
  { provider: "openrouter", modelId: "qwen/qwen3.8-flash", kind: "chat", shortName: "Qwen3.8 Flash", tested: false },
  {
    provider: "openrouter",
    modelId: "mistralai/mistral-5-flash",
    kind: "chat",
    shortName: "Mistral 5 Flash",
    tested: false,
  },
];

export const OFFERED_JUDGES: readonly OfferedJudge[] = [
  { provider: "typesafe", needs: "key" },
  { provider: "openrouter", needs: "key" },
  { provider: "anthropic", needs: "login" },
];

const SMALL_FAMILIES = [/haiku/, /luna/, /flash-lite/, /nano/, /\bmini\b/];

function classifierOf({ models }: Catalog, { provider, modelId }: ModelChoice, table: readonly ListedJudge[]) {
  const row = table.find((one) => one.provider === provider && one.modelId === modelId);
  const listedAs = row?.kind === "classifier" ? row.listedAs : modelId;
  const model = models.getModelOfType("classifier", provider, listedAs);
  return model && { ...model, id: modelId, ...(listedAs !== modelId ? { name: modelId } : {}) };
}

export type JudgeSource = { catalog: Catalog; judgeTable: readonly ListedJudge[] };

export async function judgeModels({ catalog, judgeTable }: JudgeSource) {
  const chat = await catalog.availableModels();
  const connected = [...(await catalog.connectedIds())];
  const classifiers = await Promise.all(connected.map((id) => catalog.models.getAvailableOfType("classifier", id)));
  const pinned = judgeTable
    .filter((one) => one.kind === "classifier" && one.modelId !== one.listedAs && connected.includes(one.provider))
    .flatMap((one) => classifierOf(catalog, one, judgeTable) ?? []);
  return [...pinned, ...classifiers.flat(), ...chat].map(({ provider, id, name }) => ({
    key: modelKey({ provider, modelId: id }),
    name,
    providerName: catalog.models.getProvider(provider)?.name ?? provider,
    choice: { provider, modelId: id },
  }));
}

function smallModel(available: readonly Model<Api>[]) {
  const models = available.filter(({ id }) => !/^~|healthcare/.test(id));
  for (const family of SMALL_FAMILIES) {
    const [newest] = models
      .filter(({ id }) => family.test(id))
      .sort((left, right) => right.id.localeCompare(left.id, "en", { numeric: true }));
    if (newest) return newest;
  }
  return undefined;
}

export function listedJudge(
  { catalog, judgeTable }: JudgeSource,
  row: ListedJudge,
  available: readonly Model<Api>[],
): JudgingModel | undefined {
  switch (row.kind) {
    case "classifier": {
      const model = classifierOf(catalog, row, judgeTable);
      return model && { kind: "classifier", model };
    }
    case "chat": {
      const model = available.find(({ id }) => id === row.modelId);
      return model && { kind: "chat", model };
    }
    default:
      return row satisfies never;
  }
}

export async function judgesOf(source: JudgeSource, provider: string): Promise<JudgingModel[]> {
  const { catalog, judgeTable } = source;
  if (catalog.isLocal(provider) || !(await catalog.connectedIds()).has(provider)) return [];
  const available = await catalog.models.getAvailable(provider);
  const listed = judgeTable
    .filter((row) => row.provider === provider)
    .flatMap((row) => listedJudge(source, row, available) ?? []);
  if (listed.length > 0) return listed;
  const model = smallModel(available);
  return model ? [{ kind: "chat", model }] : [];
}

export async function judgeOf(source: JudgeSource, provider: string): Promise<JudgingModel | undefined> {
  const [first] = await judgesOf(source, provider);
  return first;
}

async function savedModelJudge({ catalog, judgeTable }: JudgeSource, saved: ModelChoice): Promise<JudgeChoice> {
  const unusable = { kind: "unusable", name: saved.modelId } as const;
  if (!(await catalog.connectedIds()).has(saved.provider)) return unusable;
  const listed = judgeTable.find((one) => modelKey(one) === modelKey(saved));
  const classifier = listed?.kind === "chat" ? undefined : classifierOf(catalog, saved, judgeTable);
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
