import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { InMemoryCredentialStore } from "@earendil-works/pi-ai";
import { fauxProvider } from "@earendil-works/pi-ai/providers/faux";
import { type JudgeSetting, openSettings } from "~/config/settings.ts";
import { openCatalog } from "~/models/catalog.ts";
import { chosenJudge } from "~/models/judge-models.ts";
import { withClassifier } from "~test/support/judge.ts";

let directory = "";

beforeAll(async () => (directory = await mkdtemp(join(tmpdir(), "slash-judge-models-"))));
afterAll(() => rm(directory, { recursive: true, force: true }));

const chat = (provider: string, ...ids: string[]) =>
  fauxProvider({ provider, models: ids.map((id) => ({ id })) }).provider;

type Options = { connected: string[]; saved?: JudgeSetting; from?: string; name: string };

async function judge({ connected, saved, from = "big", name }: Options) {
  const credentials = new InMemoryCredentialStore();
  for (const id of connected) await credentials.modify(id, async () => ({ type: "api_key", key: "made-up" }));
  const providers = [
    chat("big", "opus"),
    chat("google", "gemini-3-pro"),
    chat("small", "claude-haiku-4-5", "claude-haiku-5-5", "sonnet"),
    withClassifier(chat("sorter", "sonnet")),
  ];
  const catalog = openCatalog(providers, credentials);
  const settings = openSettings(join(directory, `${name}.json`), join(directory, `${name}.lock`));
  if (saved) await settings.saveJudge(saved);
  const testedClassifiers = [{ provider: "sorter", modelId: "judge", listedAs: "judge", shortName: "judge" }];
  const found = await chosenJudge({ catalog, settings, testedClassifiers }, from);
  return "model" in found ? `${found.kind} ${found.model.provider}/${found.model.id}` : found.kind;
}

test.each([
  ["the chosen model", ["small", "sorter"], { provider: "small", modelId: "sonnet" }, "big", "chat small/sonnet"],
  ["the tested classifier of the chat provider", ["sorter", "small"], undefined, "sorter", "classifier sorter/judge"],
  [
    "the newest small model of the chat provider",
    ["small", "sorter"],
    undefined,
    "small",
    "chat small/claude-haiku-5-5",
  ],
  ["never one of another company", ["big", "small", "sorter"], undefined, "big", "none"],
  ["the same when automatic is saved", ["big", "small", "sorter"], "automatic", "big", "none"],
  ["not a Gemini model that is only large", ["google"], undefined, "google", "none"],
  ["a question when always ask is saved", ["small"], "ask", "small", "ask"],
  [
    "no other model for a chosen one that is gone",
    ["small"],
    { provider: "sorter", modelId: "judge" },
    "small",
    "unusable",
  ],
] as const)("the judge is %s", async (name, connected, saved, from, expected) => {
  expect(await judge({ connected: [...connected], saved, from, name })).toBe(expected);
});
