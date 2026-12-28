import type { Guided, Visit } from "~/auth/guide.ts";
import { COMMAND_NAME, spelled } from "~/config/name.ts";
import type { ModelChoice } from "~/config/settings.ts";
import { clean } from "~/console/rendering/clean.ts";
import { createPalette, type Palette } from "~/console/rendering/palette.ts";
import { hungRows, type Pair, pairRows } from "~/console/rendering/pairs.ts";
import { modelNames } from "~/models/model-names.ts";

export type Heading = { title: string; about: string };

type Command = [command: string, does: string];

const LABEL_COLUMN = 13;

const KINDS = [
  ["Explore", "explore-model"],
  ["Worker", "worker-model"],
  ["Summaries", "summary-model"],
] as const;

type Shown = { text: string; isConnected: boolean };

async function shownModels(app: Guided) {
  const connected = await app.catalog.connectedIds();
  const nameOf = modelNames(app);
  return (choice: ModelChoice): Shown => {
    const isConnected = connected.has(choice.provider);
    const parts = [nameOf(choice), ...(isConnected ? [] : ["not connected"])];
    return { text: clean(parts.join(" · ")), isConnected };
  };
}

type Named = Awaited<ReturnType<typeof shownModels>>;

async function checkedBy(app: Guided, named: Named): Promise<Pair[]> {
  const judge = await app.settings.savedJudge();
  if (judge === undefined) return [];
  if (typeof judge === "object") return [{ name: "Checks", text: named(judge).text }];
  return [{ name: "Checks", text: judge === "ask" ? "always ask me" : judge }];
}

type Steps = { checks: boolean; inspects: boolean };

async function readBy(app: Guided, named: Named): Promise<Pair[]> {
  const model = await app.settings.savedJudge("inspect-model");
  if (model === undefined) return [];
  if (typeof model === "object") return [{ name: "Packages", text: named(model).text }];
  return [{ name: "Packages", text: model === "ask" ? "always ask me" : model }];
}

async function savedRows(app: Guided, { checks, inspects }: Steps) {
  const named = await shownModels(app);
  const saved = await app.settings.savedModel();
  const main = saved && named(saved);
  const rows: Pair[] = main ? [{ name: "Main model", text: main.text }] : [];
  for (const [name, setting] of KINDS) {
    const choice = await app.settings.savedChoiceOf(setting);
    if (choice !== undefined) rows.push({ name, text: choice ? named(choice).text : "same as the main model" });
  }
  if (checks) rows.push(...(await checkedBy(app, named)));
  if (inspects) rows.push(...(await readBy(app, named)));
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

export async function sayReady(app: Guided, steps: Steps) {
  const columns = app.terminal.columns();
  const palette = createPalette(process.env);
  const { rows, isMainLost } = await savedRows(app, steps);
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

type Stopped = Steps & { visit: Visit };

export async function sayStopped(app: Guided, { visit, ...steps }: Stopped) {
  const connected = [...(await app.catalog.connectedIds())].map((id) => app.catalog.models.getProvider(id)?.name ?? id);
  const { rows } = await savedRows(app, steps);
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
