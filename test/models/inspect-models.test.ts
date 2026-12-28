import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { InMemoryCredentialStore } from "@earendil-works/pi-ai";
import { fauxProvider } from "@earendil-works/pi-ai/providers/faux";
import { type JudgeSetting, openSettings } from "~/config/settings.ts";
import { openCatalog } from "~/models/catalog.ts";
import { chosenInspector } from "~/models/inspect-models.ts";

let directory = "";

beforeAll(async () => (directory = await mkdtemp(join(tmpdir(), "slash-inspect-models-"))));
afterAll(() => rm(directory, { recursive: true, force: true }));

type Options = { connected: string[]; saved?: JudgeSetting; main: string };

async function inspector(name: string, { connected, saved, main }: Options) {
  const credentials = new InMemoryCredentialStore();
  for (const id of connected) await credentials.modify(id, async () => ({ type: "api_key", key: "made-up" }));
  const chat = (provider: string, ...ids: string[]) =>
    fauxProvider({ provider, models: ids.map((id) => ({ id })) }).provider;
  const providers = [chat("anthropic", "claude-haiku-5-5"), chat("other", "large", "tiny-mini"), chat("big", "large")];
  const catalog = openCatalog(providers, credentials);
  const settings = openSettings(join(directory, `${name}.json`), join(directory, `${name}.lock`));
  if (saved) await settings.saveJudge(saved, "inspect-model");
  const found = await chosenInspector({ catalog, settings, judgeTable: [] }, main);
  return found.kind === "model" ? `${found.model.provider}/${found.model.id}` : found.kind;
}

test.each([
  ["Haiku with an Anthropic login", ["anthropic", "other"], undefined, "other", "anthropic/claude-haiku-5-5"],
  ["the small model of the main provider without one", ["other"], undefined, "other", "other/tiny-mini"],
  ["none when that provider has no small one", ["big", "other"], undefined, "big", "none"],
  ["the chosen model", ["anthropic", "other"], { provider: "other", modelId: "large" }, "other", "other/large"],
  ["a question when ask is saved", ["anthropic"], "ask", "other", "ask"],
  ["unusable when the chosen one is gone", ["anthropic"], { provider: "other", modelId: "large" }, "other", "unusable"],
] as const)("the model that reads is %s", async (name, connected, saved, main, expected) => {
  expect(await inspector(name, { connected: [...connected], saved, main })).toBe(expected);
});
