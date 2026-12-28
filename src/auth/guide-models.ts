import type { Guided, Visit } from "~/auth/guide.ts";
import { type ModelChoice, modelKey } from "~/config/settings.ts";
import { listModels } from "~/models/choose-default.ts";
import { judgesOf } from "~/models/judge-models.ts";

const STEPS = [
  {
    step: 3,
    name: "explore-model",
    label: "Explore model",
    title: "Model for explore",
    note: "reads files, searches the web",
    recommends: "small",
  },
  {
    step: 4,
    name: "worker-model",
    label: "Worker model",
    title: "Model for worker",
    note: "changes code",
    recommends: "same",
  },
  {
    step: 5,
    name: "summary-model",
    label: "Summary model",
    title: "Model for summaries",
    note: "shortens long conversations",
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
    const { choice, label } = await chosenRow(app, { step, title, main, kept });
    await app.settings.saveModelOf(step.name, choice);
    app.terminal.note(`${step.label}: ${choice ? label : "same as the main model"}`);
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
    rows.unshift({ value: key, label: every.find(({ value }) => value === key)?.label ?? key, choice: kept });
  }
  const options = [...rows, { value: ANOTHER, label: "Another model…" }];
  for (;;) {
    const chosen = await app.terminal.chooseOrFirst(title, options, { note: step.note, keeps });
    if (chosen !== ANOTHER) return rows.find(({ value }) => value === chosen)!;
    const listed = await app.terminal.chooseOrBack(title, every, keeps);
    if (listed !== undefined) return every.find(({ value }) => value === listed)!;
  }
}

async function everyModel(app: Guided): Promise<Row[]> {
  const models = await listModels(app);
  return models.map(({ key, label, choice }) => ({ value: key, label, hint: key, choice }));
}

async function smallRow(app: Guided, main: ModelChoice): Promise<Row | undefined> {
  const judges = await judgesOf(app, main.provider);
  const small = judges.find((judge) => judge.kind === "chat")?.model;
  if (!small || small.id === main.modelId) return undefined;
  const choice = { provider: small.provider, modelId: small.id };
  const listed = app.judgeTable.find((one) => modelKey(one) === modelKey(choice));
  return { value: modelKey(choice), label: listed?.shortName ?? small.name, hint: "small, costs less", choice };
}
