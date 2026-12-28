import type { Provider } from "@earendil-works/pi-ai/models";
import { authenticate, type SignIn } from "~/auth/connect.ts";
import { spelled } from "~/config/name.ts";
import { type JudgeSetting, type ModelChoice, modelKey } from "~/config/settings.ts";
import { clean } from "~/console/rendering/clean.ts";
import {
  judgeModels,
  judgesOf,
  type JudgeSource,
  type JudgingModel,
  listedJudge,
  type OfferedJudge,
} from "~/models/judge-models.ts";
import { isForeground } from "~/support/foreground.ts";
import { describeFailure, Interrupted } from "~/support/interrupt.ts";

type Offering = JudgeSource & { offeredJudges: readonly OfferedJudge[] };

type Chooser = Offering & SignIn;

type Row = { value: string; label: string; hint: string } & (
  | { kind: "judge"; judge: JudgeSetting }
  | { kind: "connect"; provider: Provider; judge: ModelChoice }
  | { kind: "another" }
);

const ALWAYS_ASK: Row = { kind: "judge", value: "ask", label: "Always ask me", hint: "no model checks", judge: "ask" };

const AUTOMATIC: Row = { kind: "judge", value: "automatic", label: "Automatic", hint: "", judge: "automatic" };

const ANOTHER: Row = { kind: "another", value: "another", label: "Another model…", hint: "" };

export const shownJudge = (judge: JudgeSetting) => (typeof judge === "object" ? modelKey(judge) : judge);

function described({ judgeTable }: JudgeSource, { model }: JudgingModel, where: string) {
  const judge: ModelChoice = { provider: model.provider, modelId: model.id };
  const listed = judgeTable.find((one) => modelKey(one) === modelKey(judge));
  const hint = listed?.tested ? `tested · ${where}` : where;
  return { value: modelKey(judge), label: listed?.shortName ?? model.name, hint, judge };
}

const nameOf = ({ catalog }: JudgeSource, id: string) => catalog.models.getProvider(id)?.name ?? id;

async function ownRows(source: JudgeSource, provider: string): Promise<Row[]> {
  const judges = await judgesOf(source, provider);
  return judges.map((judge, index) => {
    const where = index === 0 ? "the provider of your chat" : `through ${nameOf(source, provider)}`;
    return { kind: "judge", ...described(source, judge, where) };
  });
}

async function otherRows(source: JudgeSource, provider: string): Promise<Row[]> {
  const ids = [...(await source.catalog.connectedIds())].filter((id) => id !== provider);
  const groups = await Promise.all(ids.map((id) => judgesOf(source, id)));
  const rank = ([first]: JudgingModel[]) => (first?.kind === "classifier" ? 0 : 1);
  return groups
    .sort((left, right) => rank(left) - rank(right))
    .flat()
    .map((judge) => ({
      kind: "judge",
      ...described(source, judge, `through ${nameOf(source, judge.model.provider)}`),
    }));
}

async function offeredRows(source: Offering): Promise<Row[]> {
  const { catalog, judgeTable, offeredJudges } = source;
  const connected = await catalog.connectedIds();
  return offeredJudges.flatMap(({ provider: id, needs }): Row[] => {
    const provider = catalog.models.getProvider(id);
    const listed = judgeTable.find((one) => one.provider === id);
    if (!provider || !listed || connected.has(id)) return [];
    const judge = listedJudge(source, listed, provider.getModels());
    if (!judge) return [];
    const where = `through ${provider.name}, needs a ${needs}`;
    return [{ kind: "connect", provider, ...described(source, judge, where) }];
  });
}

export async function judgeRows(source: Offering, provider: string): Promise<Row[]> {
  const own = await ownRows(source, provider);
  const rest = [...(await otherRows(source, provider)), ...(await offeredRows(source))];
  if (own.length === 0) return [ALWAYS_ASK, ...rest, ANOTHER];
  return [...own, ...rest, ALWAYS_ASK, ANOTHER];
}

async function connected(chooser: Chooser, { provider, judge }: Extract<Row, { kind: "connect" }>) {
  try {
    await authenticate(chooser, provider);
    return judge;
  } catch (error) {
    const why = error instanceof Interrupted ? "" : `: ${clean(describeFailure(error))}`;
    chooser.terminal.note(`${provider.name} is not connected${why}`);
    return undefined;
  }
}

async function another(chooser: Chooser) {
  try {
    return await chooseJudge(chooser);
  } catch (error) {
    if (!(error instanceof Interrupted)) throw error;
    return undefined;
  }
}

async function taken(chooser: Chooser, row: Row): Promise<JudgeSetting | undefined> {
  switch (row.kind) {
    case "judge":
      return row.judge;
    case "connect":
      return connected(chooser, row);
    case "another":
      return another(chooser);
    default:
      return row satisfies never;
  }
}

async function settled(chooser: Chooser, rows: Row[], show: () => Promise<string>): Promise<JudgeSetting> {
  for (;;) {
    const chosen = await show();
    const judge = await taken(
      chooser,
      rows.find(({ value }) => value === chosen)!,
    );
    if (judge !== undefined) return judge;
  }
}

export async function chooseJudge(chooser: Chooser): Promise<JudgeSetting> {
  const { settings, terminal } = chooser;
  const models = await judgeModels(chooser);
  const listed: Row[] = models.map(({ key, label, choice }) => ({
    kind: "judge",
    value: key,
    label,
    hint: key,
    judge: choice,
  }));
  const rows = [AUTOMATIC, ALWAYS_ASK, ...listed, ...(await offeredRows(chooser))];
  const options = rows.map(({ value, label, hint }) => ({ value, label, hint }));
  const current = shownJudge((await settings.savedJudge()) ?? "automatic");
  return settled(chooser, rows, () => terminal.choose("Choose the model that judges commands", options, current));
}

async function answered(chooser: Chooser, rows: Row[]) {
  const column = Math.max(...rows.map(({ label }) => Bun.stringWidth(label)));
  const options = rows.map(({ value, label, hint }) => ({ value, label, hint, column }));
  return settled(chooser, rows, () => chooser.terminal.chooseOrFirst("Who checks commands before they run?", options));
}

export async function askJudge(chooser: Chooser, { provider }: ModelChoice) {
  const { settings, terminal } = chooser;
  if (!terminal.opensScreens || isForeground() === false) return;
  if (!(await settings.isOn("ask-first")) || (await settings.savedJudge()) !== undefined) return;
  using _keyboard = terminal.holdKeyboard();
  const judge = await answered(chooser, await judgeRows(chooser, provider));
  await settings.saveJudge(judge);
  terminal.note(`Judge model: ${shownJudge(judge)} · ${spelled("settings")} judge-model changes it`);
}
