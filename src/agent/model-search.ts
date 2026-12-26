import type { Api, Model } from "@earendil-works/pi-ai";
import { newestFirst, partsOf } from "~/models/family.ts";

type Listed = Pick<Model<Api>, "provider" | "id" | "name" | "cost">;

const SHORTEST_CLOSE_WORD = 3;

const wholePartsOf = (text: string) => partsOf(text.replaceAll(".", "-"));

const textOf = ({ provider, id, name }: Listed) => `${provider}/${id} ${name}`.toLowerCase();

export function priceOf({ cost }: Pick<Listed, "cost">) {
  const isKnown = cost.input >= 0 && cost.output >= 0 && cost.input + cost.output > 0;
  return isKnown ? { input: cost.input, output: cost.output } : undefined;
}

export function matchingModels<One extends Listed>(models: readonly One[], search: string) {
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  const matches = models.filter((model) => words.every((word) => textOf(model).includes(word)));
  return matches.toSorted(bestFirst(words));
}

export function closeModels<One extends Listed>(models: readonly One[], search: string, most: number) {
  const words = search
    .toLowerCase()
    .split(/[\s/:_-]+/)
    .filter((word) => word.length >= SHORTEST_CLOSE_WORD);
  const shared = (model: One) => words.filter((word) => textOf(model).includes(word)).length;
  const order = bestFirst<One>(words);
  return models
    .filter((model) => shared(model) > 0)
    .toSorted((left, right) => shared(right) - shared(left) || order(left, right))
    .slice(0, most);
}

function bestFirst<One extends Listed>(words: string[]) {
  const whole = ({ provider, id }: One) => {
    const parts = wholePartsOf(`${provider}/${id}`);
    return words.filter((word) => wholePartsOf(word).every((part) => parts.includes(part))).length;
  };
  const total = (model: One) => {
    const price = priceOf(model);
    return price ? price.input + price.output : Number.MAX_VALUE;
  };
  return (left: One, right: One) =>
    whole(right) - whole(left) ||
    (whole(left) > 0 ? newestFirst(left.id, right.id) : 0) ||
    total(left) - total(right) ||
    left.id.length - right.id.length;
}
