import type { Api, Model } from "@earendil-works/pi-ai";
import type { Settings } from "~/config/settings.ts";
import { type JudgeSource, judgesOf } from "~/models/judge-models.ts";

export type InspectorChoice =
  { kind: "model"; model: Model<Api> } | { kind: "unusable"; name: string } | { kind: "none" } | { kind: "ask" };

const HAIKU = { provider: "anthropic", modelId: "claude-haiku-5-5" };

type Source = JudgeSource & { settings: Settings };

async function automatic(source: Source, main: string): Promise<InspectorChoice> {
  const { catalog } = source;
  const connected = await catalog.connectedIds();
  const haiku = connected.has(HAIKU.provider) ? catalog.models.getModel(HAIKU.provider, HAIKU.modelId) : undefined;
  if (haiku) return { kind: "model", model: haiku };
  const small = (await judgesOf(source, main)).find((one) => one.kind === "chat");
  return small ? { kind: "model", model: small.model } : { kind: "none" };
}

export async function chosenInspector(source: Source, main: string): Promise<InspectorChoice> {
  const { catalog, settings } = source;
  const saved = (await settings.savedJudge("inspect-model")) ?? "automatic";
  if (saved === "ask") return { kind: "ask" };
  if (saved === "automatic") return automatic(source, main);
  const unusable = { kind: "unusable", name: saved.modelId } as const;
  if (!(await catalog.connectedIds()).has(saved.provider)) return unusable;
  if (catalog.isLocal(saved.provider)) await catalog.load(saved);
  const model = catalog.models.getModel(saved.provider, saved.modelId);
  return model ? { kind: "model", model } : unusable;
}
