#!/usr/bin/env bun
import { setBedrockProviderModule } from "@earendil-works/pi-ai/api/bedrock-converse-stream.lazy";
import { bedrockProviderModule } from "@earendil-works/pi-ai/bedrock-provider";
import { registerBunOAuthFlows } from "@earendil-works/pi-ai/bun-oauth";
import { builtinProviders } from "@earendil-works/pi-ai/providers/all";
import { join } from "node:path";
import { homeDirectory } from "~/config/home.ts";
import { runCli } from "~/kernel.ts";
import { ollamaProvider } from "~/models/ollama.ts";
import { platformNotifier } from "~/support/alert.ts";

declare const SLASH_PROGRAM: string | undefined;

registerBunOAuthFlows();
setBedrockProviderModule(bedrockProviderModule);

process.exitCode = await runCli({
  argv: process.argv.slice(2),
  providers: [...builtinProviders(), ollamaProvider()],
  defaultModel: { provider: "anthropic", modelId: "claude-opus-5-6" },
  notifier: platformNotifier(() => join(homeDirectory(), "notifier")),
  release: typeof SLASH_PROGRAM === "string" ? SLASH_PROGRAM : undefined,
});
