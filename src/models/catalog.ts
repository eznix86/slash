import type { AuthContext, CredentialStore } from "@earendil-works/pi-ai";
import { createModels, type Provider } from "@earendil-works/pi-ai/models";

type Warn = (message: string) => void;

const COMMON = ["anthropic", "openai", "openai-codex", "google", "github-copilot", "openrouter", "ollama"];

function listRank({ provider, connected }: { provider: { id: string }; connected: boolean }) {
  const common = COMMON.indexOf(provider.id);
  return (connected ? 0 : COMMON.length + 1) + (common < 0 ? COMMON.length : common);
}

export type LocalProvider = Provider & {
  load(modelId: string, warn: Warn): Promise<void>;
  think(modelId: string, level: string | undefined): void;
};

export function openCatalog(providers: readonly Provider[], credentials: CredentialStore, warn: Warn = () => {}) {
  const models = createModels({ credentials });
  for (const provider of providers) models.setProvider(withoutAmbientKeys(provider));

  async function connectedIds() {
    const stored = await credentials.list();
    return new Set(stored.map(({ providerId }) => providerId).filter((id) => models.getProvider(id)));
  }

  function localProvider(id: string) {
    const provider = models.getProvider(id);
    return provider && "load" in provider ? (provider as LocalProvider) : undefined;
  }

  async function refreshLocal(ids: string[]) {
    const local = ids.filter(localProvider);
    return local.length > 0 ? [...(await models.refresh({ providers: local })).errors.values()] : [];
  }

  async function knownModels() {
    const connected = [...(await connectedIds())];
    return (await Promise.all(connected.map((id) => models.getAvailable(id)))).flat();
  }

  return {
    models,
    knownModels,
    isLocal: (id: string) => localProvider(id) !== undefined,
    think({ provider, modelId }: { provider: string; modelId: string }, level: string | undefined) {
      localProvider(provider)?.think(modelId, level);
    },
    async load({ provider, modelId }: { provider: string; modelId: string }, listed = () => {}) {
      const [failure] = await refreshLocal([provider]);
      listed();
      if (failure) throw failure;
      await localProvider(provider)?.load(modelId, warn);
    },
    connectedIds,
    async subscriptions() {
      const oauth = (await credentials.list()).filter(({ type }) => type === "oauth");
      return new Set(
        oauth.map(({ providerId }) => providerId).filter((id) => models.getProvider(id)?.auth.oauth?.isSubscription),
      );
    },
    async refresh(id: string) {
      if (!(await connectedIds()).has(id)) return;
      for (const failure of await refreshLocal([id])) warn(failure.message);
    },
    async providers() {
      const connected = await connectedIds();
      return models
        .getProviders()
        .filter((provider) => loginMethods(provider).length > 0)
        .map((provider) => ({ provider, connected: connected.has(provider.id) }))
        .sort((left, right) => listRank(left) - listRank(right));
    },
    async availableModels() {
      const connected = [...(await connectedIds())];
      for (const failure of await refreshLocal(connected)) warn(failure.message);
      return knownModels();
    },
  };
}

export type Catalog = ReturnType<typeof openCatalog>;

export function loginMethods({ auth }: Provider) {
  return [
    ...(auth.oauth ? [{ value: "oauth" as const, label: auth.oauth.loginLabel ?? auth.oauth.name }] : []),
    ...(auth.apiKey?.login ? [{ value: "api_key" as const, label: `Paste: ${auth.apiKey.name}` }] : []),
  ];
}

function withoutAmbientKeys(provider: Provider): Provider {
  const { apiKey } = provider.auth;
  if (!apiKey) return provider;
  const { check } = apiKey;
  return {
    ...provider,
    auth: {
      ...provider.auth,
      apiKey: {
        ...apiKey,
        resolve: async (input) =>
          input.credential ? apiKey.resolve({ ...input, ctx: withoutEnvironmentKeys(input.ctx) }) : undefined,
        check: check && (async (input) => (input.credential ? check(input) : undefined)),
      },
    },
  };
}

function withoutEnvironmentKeys(ctx: AuthContext): AuthContext {
  return {
    env: async (name) => (name.endsWith("_API_KEY") ? undefined : ctx.env(name)),
    fileExists: (path) => ctx.fileExists(path),
  };
}
