import type { Guided, Visit } from "~/auth/guide.ts";
import { COMMAND_NAME, spelled } from "~/config/name.ts";
import type { ModelChoice } from "~/config/settings.ts";
import { clean } from "~/console/rendering/clean.ts";
import { createPalette, type Palette } from "~/console/rendering/palette.ts";
import { hungRows, type Pair, pairRows } from "~/console/rendering/pairs.ts";

export type Heading = { title: string; about: string };

type Command = [command: string, does: string];

const LABEL_COLUMN = 13;

const KINDS = [
  ["Explore", "explore-model"],
  ["Worker", "worker-model"],
  ["Summaries", "summary-model"],
] as const;

type Shown = { text: string; isConnected: boolean };

async function modelNames({ catalog, judgeTable }: Guided) {
  const connected = await catalog.connectedIds();
  const available = await catalog.availableModels();
  const nameOf = ({ provider, modelId }: ModelChoice) => {
    const listed = judgeTable.find((one) => one.provider === provider && one.modelId === modelId);
    return listed?.shortName ?? catalog.models.getModel(provider, modelId)?.name ?? modelId;
  };
  const sharing = Map.groupBy(available, ({ provider, id }) => nameOf({ provider, modelId: id }));
  return (choice: ModelChoice): Shown => {
    const name = nameOf(choice);
    const isShared = new Set(sharing.get(name)?.map(({ provider }) => provider)).size > 1;
    const provider = catalog.models.getProvider(choice.provider)?.name ?? choice.provider;
    const isConnected = connected.has(choice.provider);
    const parts = [name, ...(isShared ? [provider] : []), ...(isConnected ? [] : ["not connected"])];
    return { text: clean(parts.join(" · ")), isConnected };
  };
}

type Named = Awaited<ReturnType<typeof modelNames>>;

async function checkedBy(app: Guided, named: Named): Promise<Pair[]> {
  const judge = await app.settings.savedJudge();
  if (judge === undefined) return [];
  if (typeof judge === "object") return [{ name: "Checks", text: named(judge).text }];
  return [{ name: "Checks", text: judge === "ask" ? "always ask me" : judge }];
}

async function savedRows(app: Guided, checks: boolean) {
  const named = await modelNames(app);
  const saved = await app.settings.savedModel();
  const main = saved && named(saved);
  const rows: Pair[] = main ? [{ name: "Main model", text: main.text }] : [];
  for (const [name, setting] of KINDS) {
    const choice = await app.settings.savedChoiceOf(setting);
    if (choice !== undefined) rows.push({ name, text: choice ? named(choice).text : "same as the main model" });
  }
  if (checks) rows.push(...(await checkedBy(app, named)));
  return { rows, isMainLost: main?.isConnected === false };
}

function laidOut(rows: Pair[], columns: number) {
  return rows.flatMap((row) => pairRows(row, { columns, column: LABEL_COLUMN }));
}

function commandRows(commands: Command[], columns: number, palette: Palette) {
  return commands.flatMap(([command, does]) =>
    hungRows(`${command.padEnd(LABEL_COLUMN)}${palette.muted(does)}`, columns, LABEL_COLUMN),
  );
}

export async function sayReady(app: Guided, checks: boolean) {
  const columns = app.terminal.columns();
  const palette = createPalette(process.env);
  const { rows, isMainLost } = await savedRows(app, checks);
  const lead = isMainLost ? "⚠ The main model is not connected" : `${palette.yes("✓")} slash is ready`;
  const commands: Command[] = [
    [spelled("setup"), "runs this guide again"],
    [spelled("settings"), "has the rest: chat, notifications, cost limit and more"],
  ];
  if (isMainLost) commands.unshift([spelled("models"), "chooses another model"]);
  const page = [
    ...hungRows(lead, columns, 2),
    "",
    ...laidOut(rows, columns),
    "",
    ...commandRows(commands, columns, palette),
  ];
  app.terminal.page(page.join("\n"));
}

const AGAIN = {
  first: [COMMAND_NAME, "goes on with the guide"],
  again: [spelled("setup"), "runs the guide again"],
} satisfies Record<Visit, Command>;

type Stopped = { visit: Visit; checks: boolean };

export async function sayStopped(app: Guided, { visit, checks }: Stopped) {
  const connected = [...(await app.catalog.connectedIds())].map((id) => app.catalog.models.getProvider(id)?.name ?? id);
  const { rows } = await savedRows(app, checks);
  if (connected.length === 0 && rows.length === 0) return;
  const columns = app.terminal.columns();
  const palette = createPalette(process.env);
  const providers = connected.length > 0 ? [{ name: "Connected", text: clean(connected.join(", ")) }] : [];
  const page = [
    ...hungRows("⚠ Setup stopped. This stays set:", columns, 2),
    "",
    ...laidOut([...providers, ...rows], columns),
    "",
    ...commandRows([AGAIN[visit]], columns, palette),
  ];
  app.terminal.page(page.join("\n"));
}
