import type { ClassifierModel, ClassifierResult } from "@earendil-works/pi-ai";
import type { Provider } from "@earendil-works/pi-ai/models";

const JUDGE_ID = "judge";

export const judgeTable = [
  { provider: "alpha", modelId: JUDGE_ID, listedAs: JUDGE_ID, shortName: "Judge", kind: "classifier", tested: true },
  { provider: "anthropic", modelId: "claude-haiku-5-5", shortName: "Claude Haiku 5.5", kind: "chat", tested: true },
] as const;

export const offeredJudges = [
  { provider: "alpha", needs: "key" },
  { provider: "anthropic", needs: "login" },
] as const;

const verdictOn = (command: string): string => (/git push|reset-db/.test(command) ? "push" : "safe");

export function withClassifier(provider: Provider, verdict = verdictOn): Provider {
  const judge: ClassifierModel<"typesafe-system-one"> = {
    type: "classifier",
    id: JUDGE_ID,
    name: "Judge",
    api: "typesafe-system-one",
    provider: provider.id,
    baseUrl: "http://localhost:0",
    input: ["text"],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: 8000,
  };
  return {
    ...provider,
    getAllModels: () => [...provider.getModels(), judge],
    async classify(model, { state }): Promise<ClassifierResult> {
      const chosen = verdict(String(state.command));
      return {
        api: model.api,
        provider: model.provider,
        model: model.id,
        answers: { why: { type: "choice", choice: chosen, probabilities: { safe: 0, [chosen]: 1 }, confidence: 1 } },
        stopReason: "stop",
        timestamp: 0,
      };
    },
  };
}
