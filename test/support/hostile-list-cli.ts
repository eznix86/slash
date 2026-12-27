import { testedClassifiers } from "~test/support/judge.ts";
import { fauxProvider } from "@earendil-works/pi-ai/providers/faux";
import { envApiKeyAuth } from "@earendil-works/pi-ai";
import { runCli } from "~/kernel.ts";
import { hostile } from "~test/support/hostile.ts";

const faux = fauxProvider({ provider: "alpha", models: [{ id: "small", name: hostile("model") }] });
const provider = { ...faux.provider, name: hostile("provider"), auth: { apiKey: envApiKeyAuth("key", []) } };

process.exitCode = await runCli({
  argv: process.argv.slice(2),
  providers: [provider],
  testedClassifiers,
  defaultModel: { provider: "alpha", modelId: "small" },
});
