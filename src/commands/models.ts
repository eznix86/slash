import type { App } from "~/app.ts";
import { spelled } from "~/config/name.ts";
import { chooseDefaultModel, listModels, noModels } from "~/models/choose-default.ts";
import { chooseThinking } from "~/models/choose-thinking.ts";
import { clean } from "~/console/rendering/clean.ts";

export async function modelsCommand(app: App) {
  if (app.terminal.opensScreens) {
    const chosen = await chooseDefaultModel(app);
    if (chosen) await chooseThinking(app, chosen);
    return;
  }
  const models = await listModels(app);
  const reason = models.length === 0 ? await noModels(app.catalog) : undefined;
  if (reason) process.stdout.write(`${reason}\n`);
  for (const { key, label, current, thinking } of models) {
    const row = [clean(key), clean(label), current ? "current" : "", thinking ?? ""];
    process.stdout.write(`${row.join("\t").trimEnd()}\n`);
  }
  app.terminal.insteadOfList(`Choose one with ${spelled("settings")} model <provider/id>`);
}
