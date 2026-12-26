import { afterEach, expect, setDefaultTimeout, test } from "bun:test";
import { join } from "node:path";
import { getSupportedThinkingLevels } from "@earendil-works/pi-ai/models";
import { openCatalog } from "~/models/catalog.ts";
import { ollamaProvider } from "~/models/ollama.ts";
import { fakeOllama } from "~test/support/fake-ollama.ts";
import { createProject } from "~test/support/project.ts";

setDefaultTimeout(8_000);

const thinks = ["completion", "tools", "thinking"];
let server: ReturnType<typeof fakeOllama> | undefined;
let project: Awaited<ReturnType<typeof createProject>> | undefined;
afterEach(async () => {
  await server?.stop();
  await project?.remove();
});

test.each([
  ["a template that switches thinking", { template: "{%- if enable_thinking %}" }, ["off", "medium"]],
  ["a built-in renderer", { modelfile: "FROM x\nRENDERER qwen3.5\n" }, ["off", "medium"]],
  ["a template with effort levels", { template: "{{ if .ThinkLevel }}" }, ["low", "medium", "high"]],
  ["a template without a way to control it", { template: "{{ .Prompt }}" }, ["off"]],
])("%s offers %p", async (_name, shown, levels) => {
  server = fakeOllama({ "tiny:latest": { capabilities: thinks, ...shown } });
  const credential = { type: "api_key" as const, env: { OLLAMA_ADDRESS: server.url.origin } };
  const catalog = openCatalog([ollamaProvider()], {
    read: async () => credential,
    list: async () => [{ providerId: "ollama", type: "api_key" }],
    modify: async () => credential,
    delete: async () => {},
  });
  const [model] = await catalog.availableModels();
  expect(getSupportedThinkingLevels(model!)).toEqual(levels as never);
});

test.each([
  ["nothing is saved", undefined, undefined],
  ["thinking is off", "off", "none"],
  ["thinking is on", "medium", "medium"],
])("when %s, the request asks for %s", async (_name, saved, sent) => {
  server = fakeOllama({ "tiny:latest": { capabilities: thinks, template: "{%- if enable_thinking %}" } });
  project = await createProject({ connected: [] });
  const login = { type: "api_key", env: { OLLAMA_ADDRESS: server.url.origin } };
  await Bun.write(join(project.home, "auth.json"), JSON.stringify({ ollama: login }));
  const thinking = saved ? { "ollama/tiny:latest": saved } : {};
  await Bun.write(join(project.home, "settings.json"), JSON.stringify({ thinking }));

  const run = await project.run("report", ["--model", "ollama/tiny:latest", "go"]);

  expect(run.exitCode).toBe(0);
  expect(server.chats[0].reasoning_effort).toBe(sent);
});
