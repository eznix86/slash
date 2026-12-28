import { expect, test } from "bun:test";
import { builtinProviders } from "@earendil-works/pi-ai/providers/all";
import { createModels } from "@earendil-works/pi-ai/models";
import { MAIN_TABLE } from "~/models/main-models.ts";

const models = createModels();
for (const provider of builtinProviders()) models.setProvider(provider);

test.each(MAIN_TABLE.map((row) => [`${row.provider}/${row.modelId}`, row] as const))(
  "pi-ai still lists the main model %s",
  (_name, { provider, modelId }) => {
    expect(models.getModel(provider, modelId)).toBeDefined();
  },
);
