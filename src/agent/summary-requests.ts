import type { Api, AssistantMessage, Model, SimpleStreamOptions } from "@earendil-works/pi-ai";
import { clampThinkingLevel, type Models } from "@earendil-works/pi-ai/models";
import { estimateMessageTokens } from "@earendil-works/pi-ai/utils/estimate";
import { compactionFor } from "~/agent/compaction.ts";
import type { RequestedModel, SummaryDefault } from "~/agent/subagents/model.ts";
import { modelKey } from "~/config/settings.ts";
import { clean } from "~/console/rendering/clean.ts";
import { cut } from "~/console/rendering/cut.ts";
import { flatten } from "~/console/rendering/one-line.ts";
import { messageOf } from "~/support/message-of.ts";

type Complete = Models["completeSimple"];

type Request = Parameters<Complete>;

type Plan =
  | { kind: "main" }
  | { kind: "skipped"; why: string }
  | { kind: "other"; model: Model<Api>; options: SimpleStreamOptions };

const LONGEST_WARNING = 160;

const isSummary = (options: Request[2]) => options?.cacheRetention === "none" && options.sessionId !== undefined;

type Summaries = {
  chosen: SummaryDefault | undefined;
  warn: (message: string) => void;
  spent: (failed: AssistantMessage, sessionId: string | undefined) => Promise<void>;
};

export function summaryRequests(models: Models, { chosen, warn, spent }: Summaries): Complete {
  let isWarned = false;
  function fellBack(why: string) {
    if (isWarned) return;
    isWarned = true;
    warn(cut(flatten(clean(`The main model made the summary. ${why}`)), LONGEST_WARNING));
  }

  async function planned([main, context, options]: Request): Promise<Plan> {
    if (!chosen || !options || !isSummary(options)) return { kind: "main" };
    let requested: RequestedModel | undefined;
    try {
      requested = await chosen({ provider: main.provider, modelId: main.id });
    } catch (error) {
      return { kind: "skipped", why: messageOf(error) };
    }
    if (!requested) return { kind: "main" };
    const key = modelKey(requested.model);
    const model = models.getModel(requested.model.provider, requested.model.modelId);
    if (!model) return { kind: "skipped", why: `The model ${key} is not available.` };
    const fitted = optionsFor(model, requested, options);
    const size = context.messages.reduce((tokens, message) => tokens + estimateMessageTokens(message), 0);
    if (model.contextWindow > 0 && size + (fitted.maxTokens ?? 0) > model.contextWindow) {
      return { kind: "skipped", why: `The conversation does not fit in ${key}.` };
    }
    return { kind: "other", model, options: fitted };
  }

  async function onOther({ model, options }: Extract<Plan, { kind: "other" }>, asked: Request) {
    const [, context, given] = asked;
    const key = `${model.provider}/${model.id}`;
    let failed: AssistantMessage | undefined;
    try {
      const message = await models.completeSimple(model, context, options);
      if (isUsable(message) || message.stopReason === "aborted" || given?.signal?.aborted) return message;
      failed = message;
      const why = message.stopReason === "stop" ? "no summary in its answer" : message.stopReason;
      fellBack(`${key} failed: ${message.errorMessage ?? why}`);
    } catch (error) {
      given?.signal?.throwIfAborted();
      fellBack(`${key} failed: ${messageOf(error)}`);
    }
    if (failed) await spent(failed, given?.sessionId);
    return models.completeSimple(...asked);
  }

  return async (...asked) => {
    const plan = await planned(asked);
    switch (plan.kind) {
      case "main":
        return models.completeSimple(...asked);
      case "skipped":
        fellBack(plan.why);
        return models.completeSimple(...asked);
      case "other":
        return onOther(plan, asked);
      default:
        return plan satisfies never;
    }
  };
}

function optionsFor(
  model: Model<Api>,
  { thinking }: RequestedModel,
  options: SimpleStreamOptions,
): SimpleStreamOptions {
  const { reasoning, maxTokens, ...rest } = options;
  const level = clampThinkingLevel(model, thinking ?? reasoning ?? "off");
  const limits = [maxTokens, model.maxTokens, reserved(model.contextWindow)];
  const most = Math.min(...limits.filter((limit): limit is number => limit !== undefined && limit > 0));
  return {
    ...rest,
    ...(Number.isFinite(most) ? { maxTokens: most } : {}),
    ...(level === "off" ? {} : { reasoning: level }),
  };
}

const reserved = (window: number) => (window > 0 ? Math.floor(0.8 * compactionFor(window).reserveTokens) : undefined);

function isUsable({ stopReason, content }: AssistantMessage) {
  if (stopReason !== "stop" || content.some((block) => block.type === "toolCall")) return false;
  return content.some((block) => block.type === "text" && block.text.trim() !== "");
}
