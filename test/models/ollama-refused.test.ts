import { expect, test } from "bun:test";
import { createModels } from "@earendil-works/pi-ai/models";
import { failureLine } from "~/agent/run.ts";
import { ollamaProvider } from "~/models/ollama.ts";
import { fakeOllama } from "~test/support/fake-ollama.ts";

test("a server that is gone is named with how to start it, not with the network", async () => {
  const fake = fakeOllama();
  const address = fake.url.origin;
  const stored = { type: "api_key" as const, env: { OLLAMA_ADDRESS: address } };
  const models = createModels({
    credentials: {
      read: async () => stored,
      list: async () => [],
      modify: async () => undefined,
      delete: async () => {},
    },
  });
  models.setProvider(ollamaProvider());
  await models.refresh({ providers: ["ollama"] });
  const model = models.getModels("ollama")[0]!;
  await fake.stop();

  const answer = await models.completeSimple(model, { messages: [{ role: "user", content: "hi", timestamp: 0 }] });
  const line = failureLine({ reason: "error", detail: answer.errorMessage });

  expect(line).toContain(`Ollama does not answer at ${address}. Start it with ollama serve.`);
  expect(line).not.toContain("Check your network");
});
