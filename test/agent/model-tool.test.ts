import { afterEach, expect, setDefaultTimeout, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import type { Provider } from "@earendil-works/pi-ai/models";
import { createModels } from "@earendil-works/pi-ai/models";
import {
  fauxAssistantMessage,
  type FauxModelDefinition,
  fauxProvider,
  type FauxResponseFactory,
} from "@earendil-works/pi-ai/providers/faux";
import { matchingModels } from "~/agent/model-search.ts";
import { openAgent } from "~/agent/open-agent.ts";
import { requestedModels } from "~/agent/subagents/model.ts";
import { FileCredentialStore } from "~/auth/credentials.ts";
import { openSettings } from "~/config/settings.ts";
import { openCatalog } from "~/models/catalog.ts";
import { conversationWith, fauxAgentOptions } from "~test/support/faux-agent.ts";
import { calling, handingOver, offeredTo, play, type Request, textOf } from "~test/support/subagents.ts";

setDefaultTimeout(20_000);

const cleanups: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const priced = (input: number, output: number) => ({ input, output, cacheRead: 0, cacheWrite: 0 });

const haiku = (id: string, name: string, input = 1): FauxModelDefinition => ({
  id,
  name,
  cost: priced(input, input * 5),
  contextWindow: 200_000,
});

type Kind = "key" | "subscription" | "local";

function provider(id: string, kind: Kind, models: FauxModelDefinition[]) {
  const faux = fauxProvider({ provider: id, models });
  const oauth = {
    name: id,
    isSubscription: true,
    login: async () => Promise.reject(new Error("no login")),
    refresh: async () => Promise.reject(new Error("no refresh")),
    toAuth: async () => ({ apiKey: "k" }),
  };
  const made: Provider =
    kind === "subscription"
      ? { ...faux.provider, auth: { ...faux.provider.auth, oauth } }
      : kind === "local"
        ? Object.assign({ ...faux.provider, name: "Ollama" }, { load: async () => {}, think: () => {} })
        : faux.provider;
  const credential =
    kind === "subscription"
      ? { type: "oauth", access: "secret-access", refresh: "secret-refresh", expires: Date.now() + 3_600_000 }
      : { type: "api_key", key: "secret-key" };
  return { faux, made, credential };
}

const many = (count: number) =>
  Array.from({ length: count }, (_, at) => ({ id: `bulk/thing-${at}`, cost: priced(1, 1) }));

const callingOnce = (name: string, args: object) => (request: Request) => {
  const last = request.messages.at(-1)!;
  return last.role === "toolResult" ? fauxAssistantMessage(textOf(last.content)) : calling([name, args]);
};

async function agentWith() {
  const directory = await mkdtemp(join(tmpdir(), "pi-models-"));
  cleanups.push(() => rm(directory, { recursive: true, force: true }));
  const main = provider("anthropic", "subscription", [
    haiku("claude-3-5-haiku", "Claude Haiku 3.5"),
    haiku("claude-haiku-4-5", "Claude Haiku 4.5"),
  ]);
  const router = provider("openrouter", "key", [
    haiku("anthropic/claude-haiku-4.5", "Anthropic: Claude Haiku 4.5", 2),
    { id: "mystery/haikuish", name: "Mystery", cost: priced(0, 0) },
    { id: "mystery/gratis:free", name: "Gratis", cost: priced(0, 0) },
    ...many(30),
  ]);
  const local = provider("ollama", "local", [{ id: "qwen3:8b", contextWindow: 32_000 }]);
  const all = [main, router, local];
  const models = createModels();
  for (const { made } of all) models.setProvider(made);
  const auth = join(directory, "auth.json");
  await writeFile(auth, JSON.stringify(Object.fromEntries(all.map(({ made, credential }) => [made.id, credential]))));
  const catalog = openCatalog(
    all.map(({ made }) => made),
    new FileCredentialStore(auth, join(directory, "auth.lock")),
  );
  const settings = openSettings(join(directory, "settings.json"), join(directory, "settings.lock"));
  const agent = await openAgent(
    {
      ...fauxAgentOptions(directory, models),
      model: { provider: "anthropic", modelId: "claude-haiku-4-5" },
      requestedModel: requestedModels({ catalog, settings }),
      modelList: { catalog, subagentModel: (kind) => settings.savedModelOf(`${kind}-model`) },
    },
    context,
  );
  cleanups.push(() => agent[Symbol.asyncDispose]());
  const conversation = conversationWith(agent);

  async function running(script: FauxResponseFactory) {
    for (const { faux } of all) faux.setResponses(Array.from({ length: 20 }, () => script));
    const submission = await agent.root.submit({ type: "input", content: "go" }, context);
    await submission.wait(context);
    return (await conversation.lastExchange())?.answer ?? "";
  }

  const looking = (args: object) => running(callingOnce("available_models", args));

  return { running, looking, settings };
}

const linesOf = (answer: string) => answer.split("\n");

test("every word of the search must be in the provider, id or name, in any case", async () => {
  const { looking } = await agentWith();

  const lines = linesOf(await looking({ search: "OpenRouter Haiku" }));

  expect(lines.map((line) => line.split(" · ")[0])).toEqual([
    "openrouter/anthropic/claude-haiku-4.5",
    "openrouter/mystery/haikuish",
  ]);
});

test("a line gives the key, name, prices, context and marks the model of this conversation", async () => {
  const { looking } = await agentWith();

  const answer = await looking({ search: "haiku 4.5" });

  expect(linesOf(answer)).toEqual([
    "anthropic/claude-haiku-4-5 · Claude Haiku 4.5 · $1 in, $5 out per million tokens (subscription) · 200K context · current",
    "openrouter/anthropic/claude-haiku-4.5 · Anthropic: Claude Haiku 4.5 · $2 in, $10 out per million tokens · 200K context",
  ]);
});

test("a whole word of the id comes first, then the newest of the family, and no secret is shown", async () => {
  const { looking } = await agentWith();

  const answer = await looking({ search: "haiku" });

  expect(linesOf(answer).map((line) => line.split(" · ")[0])).toEqual([
    "anthropic/claude-haiku-4-5",
    "openrouter/anthropic/claude-haiku-4.5",
    "anthropic/claude-3-5-haiku",
    "openrouter/mystery/haikuish",
  ]);
  expect(answer).not.toContain("secret");
});

test("a local model is free on your own server, and an unpriced model has no price known", async () => {
  const { looking } = await agentWith();

  expect(await looking({ search: "qwen" })).toContain("free on your own Ollama · 32K context");
  expect(await looking({ search: "mystery" })).toContain("no price known");
});

test("a model that its id calls free and that costs nothing is free", async () => {
  const { looking } = await agentWith();

  expect(await looking({ search: "gratis" })).toContain("Gratis · free · ");
});

test("among equal matches the cheaper model comes first", () => {
  const listed = (id: string, price: number) => ({ provider: "p", id, name: id, cost: priced(price, price) });

  const ids = matchingModels([listed("dear", 5), listed("unknown", 0), listed("cheap", 1)], "").map(({ id }) => id);

  expect(ids).toEqual(["cheap", "dear", "unknown"]);
});

test("a long result is cut at 25 lines and says how many are left", async () => {
  const { looking } = await agentWith();

  const lines = linesOf(await looking({ search: "thing" }));

  expect(lines).toHaveLength(26);
  expect(lines.at(-1)).toBe("and 5 more, search for more words");
});

test("without a search there are counts, the current model and the default for subagents, and no list", async () => {
  const { looking, settings } = await agentWith();
  await settings.saveModelOf("worker-model", { provider: "openrouter", modelId: "mystery/haikuish" });

  expect(linesOf(await looking({}))).toEqual([
    "openrouter: 33 models",
    "anthropic: 2 models",
    "ollama: 1 model",
    "Current model: anthropic/claude-haiku-4-5",
    "explore subagents use by default: the model of this conversation",
    "worker subagents use by default: openrouter/mystery/haikuish",
    "Give search words to list models.",
  ]);
});

test("a search that finds nothing says so and names at most 5 close ones", async () => {
  const { looking } = await agentWith();

  const lines = linesOf(await looking({ search: "thing zzz" }));

  expect(lines.slice(0, 2)).toEqual(["No connected model matches: thing zzz", "Close ones:"]);
  expect(lines).toHaveLength(7);
  expect(await looking({ search: "zzz" })).toBe("No connected model matches: zzz");
});

test.each([
  ["worker", true],
  ["explore", false],
] as const)("a %s subagent is offered the model lookup: %j", async (kind, isOffered) => {
  const { running } = await agentWith();
  let offered: string[] = [];

  await running(
    play({
      parent: handingOver({ kind, task: "look" }),
      child: (request) => {
        offered = offeredTo(request);
        return fauxAssistantMessage("done");
      },
    }),
  );

  expect(offered.includes("available_models")).toBe(isOffered);
});

test("an unknown model in a tool names at most 10 matching keys and how to search", async () => {
  const { running } = await agentWith();
  const handingOverTo = { kind: "explore", title: "t", task: "t", model: "bulk/nothing" };

  const answer = await running(callingOnce("agent", handingOverTo));

  expect(answer).toContain("Unknown model: bulk/nothing");
  expect(answer).toContain("Search with available_models.");
  expect(answer.match(/openrouter\/bulk\/thing-\d+/g)).toHaveLength(10);
});
