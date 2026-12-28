import type { Guided, Visit } from "~/auth/guide.ts";
import type { Heading } from "~/auth/guide-summary.ts";
import { spelled } from "~/config/name.ts";
import { type ModelChoice, modelKey } from "~/config/settings.ts";
import { chooseDefaultModel, listModels } from "~/models/choose-default.ts";
import { modelOptions } from "~/models/model-options.ts";

const ANOTHER = "another";

type Listed = Awaited<ReturnType<typeof listModels>>[number];

type Row = { value: string; label: string; hint: string | undefined; choice: ModelChoice };

export async function mainStep(app: Guided, visit: Visit, { title, about }: Heading): Promise<ModelChoice> {
  const saved = await app.settings.savedModel();
  const offered = await listModels(app);
  if (visit === "first" && saved && offered.some(({ choice }) => choice.provider === saved.provider)) return saved;

  const short = await shortRows(app, offered);
  if (short.length === 0) {
    const chosen = await chooseDefaultModel(app, { title, about, isKept: visit === "again", isQuiet: true });
    if (!chosen) throw new Error(`No connected provider offers a model. Run ${spelled("providers")}.`);
    return chosen;
  }

  const current = modelKey(saved ?? app.defaultModel);
  const isKept = visit === "again" && (saved !== undefined || offered.some(({ key }) => key === current));
  const rows = isKept ? withCurrent(short, current, saved ?? app.defaultModel, offered) : short;
  const { choice } = await chosenRow(app, { title, about, rows, offered, keeps: isKept ? current : undefined });
  await app.settings.saveModel(choice);
  return choice;
}

function hintFor(place: number, group: number, isFirst: boolean) {
  if (isFirst) return "recommended";
  if (place === 0) return undefined;
  return place === 2 && group === 3 ? "lowest price" : "costs less";
}

async function shortRows(app: Guided, offered: Listed[]): Promise<Row[]> {
  const byKey = new Map(offered.map((model) => [model.key, model]));
  const groups = [...(await app.catalog.connectedIds())].map((provider) =>
    app.mainTable.filter((row) => row.provider === provider).flatMap((row) => byKey.get(modelKey(row)) ?? []),
  );
  const named = groups.flat().map(({ choice }) => nameOf(app, choice));
  return groups.flatMap((group, at) =>
    group.map(({ key, label, choice }, place) => {
      const name = nameOf(app, choice);
      const isShared = named.filter((other) => other === name).length > 1;
      const isFirst = place === 0 && groups.slice(0, at).every((earlier) => earlier.length === 0);
      return { value: key, label: isShared ? label : name, hint: hintFor(place, group.length, isFirst), choice };
    }),
  );
}

function nameOf({ catalog }: Guided, { provider, modelId }: ModelChoice) {
  return catalog.models.getModel(provider, modelId)?.name ?? modelId;
}

function withCurrent(rows: Row[], key: string, choice: ModelChoice, offered: Listed[]): Row[] {
  if (rows.some(({ value }) => value === key)) return rows;
  const label = offered.find((model) => model.key === key)?.label ?? key;
  return [{ value: key, label, hint: "current", choice }, ...rows];
}

type Question = Heading & { rows: Row[]; offered: Listed[]; keeps: string | undefined };

async function chosenRow(app: Guided, { title, about, rows, offered, keeps }: Question) {
  const options = [...rows, { value: ANOTHER, label: "Another model…", hint: "all models" }];
  const every = modelOptions(offered);
  for (;;) {
    const chosen = await app.terminal.chooseOrFirst(title, options, { about, keeps });
    if (chosen !== ANOTHER) return rows.find(({ value }) => value === chosen)!;
    const listed = await app.terminal.chooseOrBack(title, every, keeps);
    if (listed !== undefined) return offered.find(({ key }) => key === listed)!;
  }
}
