import { expect, test } from "bun:test";
import { InMemoryCredentialStore } from "@earendil-works/pi-ai";
import { fauxProvider } from "@earendil-works/pi-ai/providers/faux";
import { openCatalog } from "~/models/catalog.ts";
import { modelNames } from "~/models/model-names.ts";
import { withClassifier } from "~test/support/judge.ts";

const { provider } = fauxProvider({ provider: "sorter", models: [{ id: "small", name: "Small One" }] });
const catalog = openCatalog([{ ...withClassifier(provider), name: "Sorter" }], new InMemoryCredentialStore());
const judgeTable = [
  { provider: "sorter", modelId: "pinned", listedAs: "judge", shortName: "Pinned", kind: "classifier", tested: true },
] as const;

test.each([
  ["a chat model", "sorter", "small", "Small One · Sorter"],
  ["a judge of the table", "sorter", "pinned", "Pinned · Sorter"],
  ["a judge that is not in the table", "sorter", "judge", "Judge · Sorter"],
  ["a model that nobody knows", "gone", "old", "old · gone"],
])("%s is shown by its name and its provider", (_kind, id, modelId, shown) => {
  expect(modelNames({ catalog, judgeTable })({ provider: id, modelId })).toBe(shown);
});
