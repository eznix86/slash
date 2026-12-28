import { envApiKeyAuth, type AuthInteraction, type OAuthAuth } from "@earendil-works/pi-ai";
import type { Provider } from "@earendil-works/pi-ai/models";
import { createAssistantMessageEventStream } from "@earendil-works/pi-ai/utils/event-stream";
import { fauxProvider } from "@earendil-works/pi-ai/providers/faux";
import { withClassifier } from "~test/support/judge.ts";

function keyProvider(id: string, name: string, models: string[]) {
  const tokenSize = process.env.FAUX_SCRIPT === "block" ? { min: 100_000, max: 100_000 } : undefined;
  const faux = fauxProvider({
    provider: id,
    models: models.map((model) => ({
      id: model,
      reasoning: Boolean(process.env.FAUX_THINKING) && model !== "shared",
    })),
    tokensPerSecond: 300,
    tokenSize,
  });
  const apiKey = envApiKeyAuth(`${name} API key`, [`${id.toUpperCase()}_API_KEY`]);
  const login = async (interaction: Parameters<NonNullable<typeof apiKey.login>>[0]) => {
    if (process.env.LOGIN_DELAY_MS) {
      interaction.notify({ type: "progress", message: "Preparing the sign-in" });
      await Bun.sleep(+process.env.LOGIN_DELAY_MS);
    }
    const credential = await apiKey.login!(interaction);
    if (process.env.LOGIN_REFUSED) throw new Error("the key was refused");
    return credential;
  };
  const auth = { apiKey: { ...apiKey, login } };
  const price = Number(process.env.FAUX_PRICE ?? 0);
  const provider = price ? priced(faux.provider, price) : faux.provider;
  return { setResponses: faux.setResponses, provider: withClassifier({ ...provider, name, auth }) };
}

export const alpha = keyProvider("alpha", "Alpha", ["small", "big", "shared"]);
export const beta = keyProvider("beta", "Beta", ["shared"]);

async function loginWithCallbackOrPaste(interaction: AuthInteraction) {
  const callbackWon = new AbortController();
  interaction.notify({ type: "auth_url", url: "https://gamma.example/approve" });
  if (process.env.GAMMA_CALLBACK === "arrives") setTimeout(() => callbackWon.abort(), 500);
  const code = await interaction
    .prompt({ type: "manual_code", message: "Paste the redirect URL", signal: callbackWon.signal })
    .catch((error) => {
      if (!callbackWon.signal.aborted) throw error;
      return "from-callback";
    });
  return { type: "oauth" as const, access: code, refresh: "r", expires: Date.now() + 3_600_000 };
}

const oauth: OAuthAuth = {
  name: "Gamma sign-in",
  login: loginWithCallbackOrPaste,
  refresh: async (credential) => credential,
  toAuth: async (credential) => ({ apiKey: credential.access }),
};

const gammaModels = fauxProvider({ provider: "gamma", models: [{ id: "gem" }] });

export const gamma: Provider = { ...gammaModels.provider, name: "Gamma", auth: { oauth } };

export function priced(provider: Provider, dollars: number): Provider {
  const charged =
    (stream: Provider["stream"]): Provider["stream"] =>
    (...request) => {
      const paid = createAssistantMessageEventStream();
      void (async () => {
        for await (const event of stream(...request)) {
          if (event.type === "done") event.message.usage.cost.total = dollars;
          paid.push(event);
        }
        paid.end();
      })();
      return paid;
    };
  return {
    ...provider,
    stream: charged(provider.stream),
    streamSimple: charged(provider.streamSimple as Provider["stream"]) as Provider["streamSimple"],
  };
}
