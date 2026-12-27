import { openSettings } from "~/config/settings.ts";

const [path, lockPath, writes] = process.argv.slice(2) as [string, string, "model" | "chat"];
const settings = openSettings(path, lockPath);

for (let turn = 1; turn <= 100; turn++) {
  const model = { provider: "alpha", modelId: `model-${turn}` };
  const isOn = turn % 2 === 1;
  if (writes === "model") await settings.saveModel(model);
  else await settings.setOn("chat", isOn);
  const kept =
    writes === "model"
      ? (await settings.savedModel())?.modelId === model.modelId
      : (await settings.isOn("chat")) === isOn;
  if (!kept) {
    console.error(`lost the ${writes} of turn ${turn}`);
    process.exit(1);
  }
}
