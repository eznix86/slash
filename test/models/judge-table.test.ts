import { expect, test } from "bun:test";
import { builtinProviders } from "@earendil-works/pi-ai/providers/all";
import { createModels } from "@earendil-works/pi-ai/models";
import { JUDGE_TABLE, OFFERED_JUDGES } from "~/models/judge-models.ts";

const models = createModels();
for (const provider of builtinProviders()) models.setProvider(provider);

test.each(JUDGE_TABLE.map((row) => [`${row.provider}/${row.modelId}`, row] as const))(
  "pi-ai still lists the judge %s",
  (_name, row) => {
    const found =
      row.kind === "classifier"
        ? models.getModelOfType("classifier", row.provider, row.listedAs)
        : models.getModel(row.provider, row.modelId);
    expect(found).toBeDefined();
  },
);

test("each provider that is offered before it is connected has a judge in the table", () => {
  for (const { provider } of OFFERED_JUDGES) expect(JUDGE_TABLE.map((row) => row.provider)).toContain(provider);
});
