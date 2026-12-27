import type { AssistantMessageEventStream, Model, ProviderStreams } from "@earendil-works/pi-ai";
import { openAICompletionsApi } from "@earendil-works/pi-ai/api/openai-completions.lazy";
import { createProvider } from "@earendil-works/pi-ai/models";
import { createAssistantMessageEventStream } from "@earendil-works/pi-ai/utils/event-stream";
import type { LocalProvider } from "~/models/catalog.ts";
import * as server from "~/models/ollama-server.ts";

const ENOUGH_CONTEXT = 16_000;
const ADDRESS = "OLLAMA_ADDRESS";
const REFUSED = /ECONNREFUSED|connection ?refused/i;

export function ollamaProvider(): LocalProvider {
  let address = server.DEFAULT_ADDRESS;
  const trainedContexts = new Map<string, number | undefined>();
  const provider = createProvider({
    id: "ollama",
    name: "Ollama",
    auth: {
      apiKey: {
        name: "Ollama server address",
        async login({ prompt, signal }) {
          const typed = await prompt({
            type: "text",
            message: "Ollama server address",
            placeholder: server.DEFAULT_ADDRESS,
          });
          const chosen = server.serverAddress(typed);
          await server.checkServer(chosen, signal);
          return { type: "api_key", env: { [ADDRESS]: chosen } };
        },
        async resolve({ credential }) {
          const stored = credential?.env?.[ADDRESS];
          if (!stored) return undefined;
          return { auth: { apiKey: "ollama", baseUrl: `${stored}/v1` }, env: credential.env };
        },
      },
    },
    models: [],
    async fetchModels({ credential, signal }) {
      const stored = credential?.type === "api_key" ? credential.env?.[ADDRESS] : undefined;
      address = stored ?? address;
      const usable = (await server.listServerModels(address, signal)).filter((model) => model.hasTools);
      if (usable.length === 0) {
        throw new Error("Ollama has no model that can use tools. Get one with ollama pull <model>.");
      }
      for (const { id, trainedContext } of usable) trainedContexts.set(id, trainedContext);
      return usable.map((model) => describe(model, address));
    },
    api: { "openai-completions": namingServer(openAICompletionsApi()) },
  });

  return {
    ...provider,
    think(modelId, level) {
      const model = provider.getModels().find((candidate) => candidate.id === modelId);
      const map = model?.thinkingLevelMap;
      if (!map || map.off === null) return;
      Object.assign(model, { thinkingLevelMap: { ...map, off: level === "off" ? "none" : undefined } });
    },
    async load(modelId, warn) {
      const model = provider.getModels().find((candidate) => candidate.id === modelId);
      if (!model) return;
      const context = (await server.loadServerModel(address, modelId)) ?? model.contextWindow;
      Object.assign(model, { contextWindow: context });
      if (context >= ENOUGH_CONTEXT) return;
      const trained = trainedContexts.get(modelId);
      const remedy =
        trained && context >= trained
          ? "This model cannot take more."
          : "Raise OLLAMA_CONTEXT_LENGTH on the server, or num_ctx in a Modelfile.";
      warn(`Ollama gives ${modelId} only ${context} tokens of context. ${remedy}`);
    },
  };
}

function namingServer({ stream, streamSimple }: ProviderStreams): ProviderStreams {
  return {
    stream: (model, context, options) => named(model.baseUrl, stream(model, context, options)),
    streamSimple: (model, context, options) => named(model.baseUrl, streamSimple(model, context, options)),
  };
}

function named(baseUrl: string, events: AssistantMessageEventStream) {
  const passed = createAssistantMessageEventStream();
  void (async () => {
    for await (const event of events) {
      if (event.type === "error" && REFUSED.test(event.error.errorMessage ?? "")) {
        const { message } = server.unreachable(baseUrl.replace(/\/v1$/, ""));
        event.error.errorMessage = `${message} (${event.error.errorMessage})`;
      }
      passed.push(event);
    }
    passed.end();
  })();
  return passed;
}

const THINKING_LEVELS = {
  toggle: { minimal: null, low: null, high: null, xhigh: null, max: null, medium: "medium" },
  levels: { off: null, minimal: null },
} as const;

function describe(model: server.OllamaModel, address: string): Model<"openai-completions"> {
  const { id, hasThinking, hasVision, thinkingControl, trainedContext = 4096, contextParameter } = model;
  return {
    id,
    name: id,
    api: "openai-completions",
    provider: "ollama",
    baseUrl: `${address}/v1`,
    reasoning: hasThinking && thinkingControl !== "none",
    thinkingLevelMap: thinkingControl === "none" ? undefined : THINKING_LEVELS[thinkingControl],
    input: hasVision ? ["text", "image"] : ["text"],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: Math.min(contextParameter ?? trainedContext, trainedContext),
    maxTokens: 0,
    compat: { supportsStore: false, supportsDeveloperRole: false, maxTokensField: "max_tokens" },
  };
}
