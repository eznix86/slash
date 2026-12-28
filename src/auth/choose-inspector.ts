import type { Heading } from "~/auth/guide-summary.ts";
import { type JudgeSetting, modelKey } from "~/config/settings.ts";
import { chosenInspector } from "~/models/inspect-models.ts";
import type { JudgeSource } from "~/models/judge-models.ts";
import { listModels } from "~/models/choose-default.ts";
import { modelOptions } from "~/models/model-options.ts";
import type { Guided } from "~/auth/guide.ts";

const ASK = { value: "ask", label: "No model: ask me", hint: "new packages are asked about" };
const AUTOMATIC = { value: "automatic", label: "Automatic", hint: "" };

const shown = (saved: JudgeSetting) => (typeof saved === "object" ? modelKey(saved) : saved);

async function automaticRow(app: JudgeSource & Pick<Guided, "settings">, provider: string) {
  const unsaved = { ...app.settings, savedJudge: async () => undefined };
  const found = await chosenInspector({ ...app, settings: unsaved }, provider);
  if (found.kind !== "model") return undefined;
  const key = modelKey({ provider: found.model.provider, modelId: found.model.id });
  const listed = app.judgeTable.find((one) => modelKey(one) === key);
  const name = app.catalog.models.getProvider(found.model.provider)?.name ?? found.model.provider;
  const why = /haiku/.test(found.model.id) ? "recommended" : "small, costs less";
  return { value: AUTOMATIC.value, label: listed?.shortName ?? found.model.name, hint: `${name} · ${why}` };
}

export const PACKAGES_QUESTION = "Who reads new packages?";

export const PACKAGES_ABOUT = "Outside code is read before it is installed or run";

export async function inspectorStep(app: Guided, provider: string, { title, about, isKept }: Heading & Asked) {
  const current = isKept ? shown((await app.settings.savedJudge("inspect-model")) ?? "automatic") : undefined;
  const automatic = await automaticRow(app, provider);
  const rows = [...(automatic ? [automatic] : []), ASK];
  const isListed = current === undefined || rows.some(({ value }) => value === current);
  const options = isListed ? rows : [{ value: current, label: current, hint: "current" }, ...rows];
  const chosen = await app.terminal.chooseOrFirst(title, options, { about, keeps: current });
  if (chosen === current) return;
  if (chosen === ASK.value) return app.settings.saveJudge("ask", "inspect-model");
  if (chosen === AUTOMATIC.value) return app.settings.saveJudge("automatic", "inspect-model");
}

type Asked = { isKept: boolean };

type Chooser = Parameters<typeof listModels>[0] & Pick<Guided, "terminal">;

export async function chooseInspector(app: Chooser) {
  const models = await listModels(app);
  const options = [AUTOMATIC, ASK, ...modelOptions(models)];
  const current = shown((await app.settings.savedJudge("inspect-model")) ?? "automatic");
  const chosen = await app.terminal.choose("Inspect model", options, current);
  if (chosen === ASK.value) return "ask";
  return models.find(({ key }) => key === chosen)?.choice ?? "automatic";
}
