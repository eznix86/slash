import { defineExtension, defineTool } from "@earendil-works/pi-durable";
import { obj, opt, str } from "@earendil-works/pi-schema";
import { closeModels, matchingModels, priceOf } from "~/agent/model-search.ts";
import { said } from "~/agent/said.ts";
import { type Kind, KINDS } from "~/agent/subagents/kinds.ts";
import { type ModelChoice, modelKey } from "~/config/settings.ts";
import { MODELS_TOOL } from "~/console/components/tool-words.ts";
import { compactCount } from "~/console/measurements.ts";
import { clean } from "~/console/rendering/clean.ts";
import { flatten } from "~/console/rendering/one-line.ts";
import type { Catalog } from "~/models/catalog.ts";
import { counted } from "~/support/counted.ts";

export type ModelList = { catalog: Catalog; subagentModel: (kind: Kind) => Promise<ModelChoice | undefined> };

const MOST_LINES = 25;
const MOST_CLOSE = 5;

const DESCRIPTION =
  "Looks up the models that the user has connected. Look a model up here before you name one in another tool or " +
  "write one down. Never name a model from memory. search takes words that must all be in the provider, id or name, " +
  'such as "haiku", "anthropic haiku" or "openrouter flash". Without search you get the count for each provider, ' +
  "the current model and the default for each kind of subagent. When the user gives a loose name such as haiku and the results " +
  "differ in a way that matters (another provider, another version), ask with ask_user which one is meant, with " +
  "provider, version and price in the choices, the most likely first. Do not ask when only one fits or the user " +
  "named it exactly. Afterwards use and write the full provider/id.";

const parameters = obj({
  search: opt(str({ description: "Words that must all match. Omit for the counts and the current model" })),
});

type Available = Awaited<ReturnType<Catalog["availableModels"]>>;

export function modelTools({ catalog, subagentModel }: ModelList) {
  async function lines(models: Available, current: ModelChoice | undefined) {
    const subscribed = await catalog.subscriptions();
    const running = current && modelKey(current);

    function priceWords(model: Available[number]) {
      if (catalog.isLocal(model.provider)) {
        return `free on your own ${catalog.models.getProvider(model.provider)?.name}`;
      }
      const price = priceOf(model);
      const unpriced = model.id.endsWith(":free") ? "free" : "no price known";
      const words = price ? `$${price.input} in, $${price.output} out per million tokens` : unpriced;
      return subscribed.has(model.provider) ? `${words} (subscription)` : words;
    }

    return models.map((model) => {
      const key = modelKey({ provider: model.provider, modelId: model.id });
      const context = `${compactCount(model.contextWindow)} context`;
      const mark = key === running ? ["current"] : [];
      return flatten(clean([key, model.name, priceWords(model), context, ...mark].join(" · ")));
    });
  }

  async function counts(models: Available, current: ModelChoice | undefined) {
    const perProvider = [...Map.groupBy(models, (model) => model.provider)]
      .toSorted(([, left], [, right]) => right.length - left.length)
      .map(([provider, offered]) => `${provider}: ${counted(offered.length, "model")}`);
    const defaults = await Promise.all(
      KINDS.map(async (kind) => {
        const preferred = await subagentModel(kind);
        const words = preferred ? modelKey(preferred) : "the model of this conversation";
        return `${kind} subagents use by default: ${words}`;
      }),
    );
    return [
      ...perProvider,
      `Current model: ${current ? modelKey(current) : "none"}`,
      ...defaults,
      "Give search words to list models.",
    ];
  }

  async function found(models: Available, search: string, current: ModelChoice | undefined) {
    const matches = matchingModels(models, search);
    if (matches.length === 0) {
      const close = await lines(closeModels(models, search, MOST_CLOSE), current);
      const near = close.length > 0 ? ["Close ones:", ...close] : [];
      return [`No connected model matches: ${search}`, ...near];
    }
    const listed = await lines(matches.slice(0, MOST_LINES), current);
    const left = matches.length - listed.length;
    return left > 0 ? [...listed, `and ${left} more, search for more words`] : listed;
  }

  const tool = defineTool({
    name: MODELS_TOOL,
    description: DESCRIPTION,
    parameters,
    replay: "safe",
    async execute({ search }, api, context) {
      const models = await catalog.availableModels();
      const current = (await api.agent(context)).model;
      if (models.length === 0) return said("No provider is connected.");
      const words = search?.trim();
      return said((words ? await found(models, words, current) : await counts(models, current)).join("\n"));
    },
  });
  return defineExtension({ name: "model-list", tools: [tool] });
}
