import type { Catalog } from "~/models/catalog.ts";
import { spelled } from "~/config/name.ts";
import { chooseProvider } from "~/auth/choose-provider.ts";
import { connect, type SignIn } from "~/auth/connect.ts";
import { type Guided, runGuide } from "~/auth/guide.ts";
import { isForeground } from "~/support/foreground.ts";
import { chooseDefaultModel, type ModelChooser, NONE_CONNECTED } from "~/models/choose-default.ts";
import type { ModelChoice } from "~/config/settings.ts";
import { newestOfFamily } from "~/models/family.ts";

export async function modelForRun(app: Guided, requested: string | undefined): Promise<ModelChoice> {
  const { catalog, settings, terminal, defaultModel } = app;
  const isFullTerminal = terminal.opensScreens && isForeground() !== false;
  if (isFullTerminal && (await settings.setupState()) === "started") await runGuide(app, "first");
  const connected = await catalog.connectedIds();
  if (connected.size === 0) {
    if (!terminal.isInteractive) throw new Error(NONE_CONNECTED);
    return connectFirst(app, requested);
  }
  const usual = (await settings.savedModel()) ?? defaultModel;
  const model = requested ? await findModel(catalog, requested, usual.provider) : usual;
  if (connected.has(model.provider)) return model;

  const provider = catalog.models.getProvider(model.provider);
  if (!requested && connected.size > 0) return chooseAmongConnected(app, provider?.name ?? model.provider);
  if (!provider) throw new Error(`Unknown provider: ${model.provider}. Run ${spelled("providers")}.`);
  if (!terminal.isInteractive) throw new Error(`${provider.name} is not connected. Run ${spelled("providers")}.`);
  await connect(app, provider);
  return requested ? model : ((await settings.savedModel()) ?? model);
}

async function connectFirst(app: Guided, requested: string | undefined): Promise<ModelChoice> {
  using _keyboard = app.terminal.holdKeyboard();
  if (app.terminal.opensScreens && isForeground() !== false) await runGuide(app, "first");
  else await connectOne(app);
  return modelForRun(app, requested);
}

async function connectOne(app: SignIn) {
  app.terminal.showLogo();
  app.terminal.note("No model is connected yet. Choose a provider.");
  const { provider } = await chooseProvider(app);
  await connect(app, provider);
}

async function chooseAmongConnected(app: ModelChooser, missing: string) {
  if (!app.terminal.isInteractive) {
    throw new Error(`${missing} is not connected. Choose a model with ${spelled("models")}.`);
  }
  const chosen = await chooseDefaultModel(app);
  if (!chosen) throw new Error(`No connected provider offers a model. Run ${spelled("providers")}.`);
  return chosen;
}

export async function findModel(catalog: Catalog, requested: string, usualProvider?: string): Promise<ModelChoice> {
  const [provider = "", ...rest] = requested.split("/");
  const modelId = rest.join("/");
  if (catalog.isLocal(provider) || catalog.models.getModel(provider, modelId)) return { provider, modelId };

  const available = await catalog.availableModels();
  const named = available.filter((model) => model.id === requested);
  const matches = named.length > 0 ? named : newestOfFamily(available, requested, usualProvider);
  const [only, ...others] = matches;
  if (!only) throw new Error(`Unknown model: ${requested}. Use provider/id, or see ${spelled("models")}.`);
  if (others.length > 0) {
    const offers = matches.map((model) => `${model.provider}/${model.id}`).join(", ");
    throw new Error(`The model ${requested} is ambiguous. Use one of: ${offers}`);
  }
  return { provider: only.provider, modelId: only.id };
}
