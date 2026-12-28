import type { Guided, Visit } from "~/auth/guide.ts";
import { type ModelChoice, modelKey } from "~/config/settings.ts";
import { listModels } from "~/models/choose-default.ts";
import { judgesOf } from "~/models/judge-models.ts";
import { modelOptions } from "~/models/model-options.ts";

const STEPS = [
  {
    step: 3,
    name: "explore-model",
    title: "Model for explore",
    about: "Reads files and searches the web",
    recommends: "small",
  },
  {
    step: 4,
    name: "worker-model",
    title: "Model for worker",
    about: "Changes code for the main model",
    recommends: "same",
  },
  {
    step: 5,
    name: "summary-model",
    title: "Model for summaries",
    about: "Shortens long conversations",
    recommends: "same",
  },
] as const;

type Step = (typeof STEPS)[number];

const SAME = "same";
const ANOTHER = "another";

type Row = { value: string; label: string; hint?: string; choice: ModelChoice | null };

const SAME_ROW: Row = { value: SAME, label: "Same as the main model", choice: null };

type Asked = { visit: Visit; main: ModelChoice; titled: (step: number, title: string) => string };

export async function kindSteps(app: Guided, { visit, main, titled }: Asked) {
  const saved = await Promise.all(STEPS.map(({ name }) => app.settings.savedChoiceOf(name)));
  const connected = await app.catalog.connectedIds();
  for (const [index, step] of STEPS.entries()) {
    const current = saved[index];
    const isSet = current === null || (current !== undefined && connected.has(current.provider));
    if (visit === "first" && isSet) continue;
    const kept = visit === "again" ? (current ?? null) : undefined;
    const title = titled(step.step, step.title);
    const { choice } = await chosenRow(app, { step, title, main, kept });
    await app.settings.saveModelOf(step.name, choice);
  }
}

type Question = { step: Step; title: string; main: ModelChoice; kept: ModelChoice | null | undefined };

async function chosenRow(app: Guided, { step, title, main, kept }: Question): Promise<Row> {
  const every = await everyModel(app);
  const small = await smallRow(app, main);
  const rows = step.recommends === "small" && small ? [small, SAME_ROW] : [SAME_ROW, ...(small ? [small] : [])];
  const keeps = kept === undefined ? undefined : kept === null ? SAME : modelKey(kept);
  if (kept && !rows.some(({ value }) => value === keeps)) {
    const key = modelKey(kept);
    const { label = key, hint } = every.find(({ value }) => value === key) ?? {};
    rows.unshift({ value: key, label, hint, choice: kept });
  }
  const options = [...rows, { value: ANOTHER, label: "Another model…" }];
  for (;;) {
    const chosen = await app.terminal.chooseOrFirst(title, options, { about: step.about, keeps });
    if (chosen !== ANOTHER) return rows.find(({ value }) => value === chosen)!;
    const listed = await app.terminal.chooseOrBack(title, every, keeps);
    if (listed !== undefined) return every.find(({ value }) => value === listed)!;
  }
}

async function everyModel(app: Guided): Promise<Row[]> {
  const models = await listModels(app);
  return modelOptions(models).map((option, at) => ({ ...option, choice: models[at]!.choice }));
}

async function smallRow(app: Guided, main: ModelChoice): Promise<Row | undefined> {
  const judges = await judgesOf(app, main.provider);
  const small = judges.find((judge) => judge.kind === "chat")?.model;
  if (!small || small.id === main.modelId) return undefined;
  const choice = { provider: small.provider, modelId: small.id };
  const listed = app.judgeTable.find((one) => modelKey(one) === modelKey(choice));
  const provider = app.catalog.models.getProvider(small.provider)?.name ?? small.provider;
  const hint = `${provider} · small, costs less`;
  return { value: modelKey(choice), label: listed?.shortName ?? small.name, hint, choice };
}
