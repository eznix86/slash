import { expect, test } from "bun:test";
import { createList, matching } from "~/console/prompts/list.ts";

const models = [
  { value: "anthropic/claude-opus-5-6", label: "Anthropic: Claude Opus 5.6" },
  { value: "anthropic/claude-opus-5-5", label: "Anthropic: Claude Opus 5.5" },
  { value: "anthropic/claude-haiku-5-5", label: "Anthropic: Claude Haiku 5.5" },
  { value: "openrouter/anthropic/claude-opus-5.6", label: "OpenRouter: Claude Opus 5.6" },
  { value: "ollama/qwen3.5", label: "Ollama: Qwen 3.5" },
];

function found(text: string) {
  const list = { ...createList(models), filter: { before: text, after: "" } };
  return matching(models, list).map(({ value }) => value);
}

const opuses = [models[0]!.value, models[1]!.value, models[3]!.value];

test("a filter finds rows that hold all its words, in any order", () => {
  expect(found("anthropic opus")).toEqual(opuses);
  expect(found("opus  Anthropic ")).toEqual(opuses);
  expect(found("haiku opus")).toEqual([]);
});

test("a filter forgives a typing mistake, also in a word that is not finished", () => {
  expect(found("antrhopic opus")).toEqual(opuses);
  expect(found("antrhop")).toHaveLength(4);
  expect(found("olama")).toEqual(["ollama/qwen3.5"]);
});

test("a version number is never taken for another one", () => {
  expect(found("opus 5.7")).toEqual([]);
});

test("a filter with an exact match does not add rows that only look like it", () => {
  const rows = [
    { value: "1", label: "deploy" },
    { value: "2", label: "deplay" },
  ];
  expect(matching(rows, { ...createList(rows), filter: { before: "deploy", after: "" } })).toEqual([rows[0]!]);
});
