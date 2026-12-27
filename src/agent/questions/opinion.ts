import type { Api, AssistantMessage, ClassifierResult, Model, Models, Usage } from "@earendil-works/pi-ai";
import { getSupportedThinkingLevels } from "@earendil-works/pi-ai";
import { QUESTION, REASONS, SAFE, SAFE_FROM } from "~/agent/questions/criteria.ts";
import type { JudgingModel } from "~/models/judge-models.ts";
import { isRecord } from "~/support/guards.ts";
import { textOf } from "~/support/message-text.ts";
import { parsedJson } from "~/support/parsed-json.ts";

export type Opinion =
  | { kind: "safe"; probability?: number }
  | { kind: "ask"; name: string; reason: string; probability?: number }
  | { kind: "failed"; how: "unreachable" | "unclear" };

export type Consulted = { opinion: Opinion; usage: Usage | undefined };

export type State = Record<string, unknown>;

export type Asker = Pick<Models, "classify" | "completeSimple">;

export type Timing = { signal?: AbortSignal; now: number };

const LONGEST_ANSWER = 1000;

const UNREACHABLE: Opinion = { kind: "failed", how: "unreachable" };
const UNCLEAR: Opinion = { kind: "failed", how: "unclear" };

function named(name: string): Opinion {
  if (name === SAFE) return { kind: "safe" };
  return Object.hasOwn(REASONS, name) ? { kind: "ask", name, reason: REASONS[name]!.says } : UNCLEAR;
}

function classified(result: ClassifierResult): Opinion {
  if (result.stopReason !== "stop") return UNREACHABLE;
  const answer = result.answers.why;
  if (answer?.type !== "choice") return UNCLEAR;
  const probability = answer.probabilities[SAFE];
  if (probability === undefined) return UNCLEAR;
  if (probability >= SAFE_FROM) return { kind: "safe", probability };
  const [worst] = Object.entries(answer.probabilities)
    .filter(([name]) => name !== SAFE)
    .sort((left, right) => right[1] - left[1]);
  if (!worst) return UNCLEAR;
  const opinion = named(worst[0]);
  return opinion.kind === "ask" ? { ...opinion, probability } : opinion;
}

const CRITERIA = Object.fromEntries(Object.entries(REASONS).map(([name, { when }]) => [name, when]));

const INSTRUCTIONS = [
  QUESTION,
  ...Object.entries(CRITERIA).map(([name, when]) => `"${name}": ${when}.`),
  `Answer with one JSON object and nothing else: {"answer":"<one of the names>"}`,
].join("\n");

const FENCE = /^```(?:json)?\s*|\s*```$/g;

type Prompted = { system: string; data: unknown };

export function requested(models: Asker, model: Model<Api>, { system, data }: Prompted, { signal, now }: Timing) {
  const [lowest] = getSupportedThinkingLevels(model);
  return models.completeSimple(
    model,
    { systemPrompt: system, messages: [{ role: "user", content: JSON.stringify(data), timestamp: now }] },
    { signal, maxTokens: LONGEST_ANSWER, ...(lowest && lowest !== "off" ? { reasoning: lowest } : {}) },
  );
}

const keysIn = (json: string) =>
  json.match(/"(?:[^"\\]|\\.)*"\s*:?/g)?.filter((token) => token.endsWith(":")).length ?? 0;

type Shape = { keys: number; isFenceRead?: boolean };

export function objectIn(message: AssistantMessage, { keys, isFenceRead = false }: Shape) {
  if (message.stopReason !== "stop") return undefined;
  const written = textOf(message);
  const text = isFenceRead ? written.trim().replace(FENCE, "") : written;
  const answer = parsedJson(text);
  return isRecord(answer) && keysIn(text) === keys ? answer : undefined;
}

function completed(message: AssistantMessage): Opinion {
  if (message.stopReason === "error" || message.stopReason === "aborted") return UNREACHABLE;
  const answer = objectIn(message, { keys: 1, isFenceRead: true });
  return typeof answer?.answer === "string" ? named(answer.answer) : UNCLEAR;
}

export async function consult(
  models: Asker,
  judging: JudgingModel,
  state: State,
  { signal, now }: Timing,
): Promise<Consulted> {
  if (judging.kind === "classifier") {
    const question = { type: "choice", instructions: QUESTION, criteria: CRITERIA } as const;
    const context = { state: state as never, questions: { why: question } };
    const result = await models.classify(judging.model, context, { signal });
    return { opinion: classified(result), usage: result.usage };
  }
  const prompted = { system: INSTRUCTIONS, data: state };
  const message = await requested(models, judging.model, prompted, { signal, now });
  return { opinion: completed(message), usage: message.usage };
}
