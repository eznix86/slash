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
  type ListedJudge,
  listedJudge,
  type OfferedJudge,
} from "~/models/judge-models.ts";
import { isForeground } from "~/support/foreground.ts";
import { describeFailure, Interrupted } from "~/support/interrupt.ts";

export type Offering = JudgeSource & { offeredJudges: readonly OfferedJudge[] };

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

function madeForThis(source: Offering, chat: string, row: Row, { provider }: ListedJudge): Row {
  const through = provider === chat ? "" : ` · through ${nameOf(source, provider)}`;
  return { ...row, hint: `recommended · made for this${through}` };
}

function toConnect({ offeredJudges }: Offering, row: Extract<Row, { kind: "connect" }>): Row {
  const needs = offeredJudges.find(({ provider }) => provider === row.provider.id)!.needs;
  return { ...row, hint: `recommended · needs a ${row.provider.name} ${needs}` };
}

export async function judgeRows(source: Offering, provider: string): Promise<Row[]> {
  const own = await ownRows(source, provider);
  const others = await otherRows(source, provider);
  const offered = await offeredRows(source);
  const recommended = source.judgeTable.filter((one) => one.recommended);
  const listedAs = (row: Row) => recommended.find((one) => modelKey(one) === row.value);
  const connected = [...own, ...others];
  const [usable] = recommended.flatMap((one) =>
    connected.filter((row) => row.value === modelKey(one)).map((row) => madeForThis(source, provider, row, one)),
  );
  if (usable) {
    const rest = [...connected, ...offered].filter((row) => !listedAs(row));
    return [usable, ...rest, ALWAYS_ASK, ANOTHER];
  }
  const connect = offered.find((row) => row.kind === "connect" && listedAs(row));
  const suggested = connect?.kind === "connect" ? [toConnect(source, connect)] : [];
  const unsuggested = offered.filter((row) => row !== connect);
  if (own.length === 0) return [ALWAYS_ASK, ...suggested, ...others, ...unsuggested, ANOTHER];
  return [own[0]!, ...suggested, ...own.slice(1), ...others, ...unsuggested, ALWAYS_ASK, ANOTHER];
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

async function settled(chooser: Chooser, rows: Row[], show: () => Promise<string | undefined>) {
  for (;;) {
    const chosen = await show();
    if (chosen === undefined) return undefined;
    const judge = await taken(
      chooser,
      rows.find(({ value }) => value === chosen)!,
    );
    if (judge !== undefined) return judge;
  }
}

const TITLE = "Choose the model that judges commands";

async function everyJudge(chooser: Chooser) {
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
  const current = shownJudge((await chooser.settings.savedJudge()) ?? "automatic");
  return { rows, options, current };
}

export async function chooseJudge(chooser: Chooser): Promise<JudgeSetting> {
  const { rows, options, current } = await everyJudge(chooser);
  const judge = await settled(chooser, rows, () => chooser.terminal.choose(TITLE, options, current));
  return judge!;
}

async function another(chooser: Chooser) {
  const { rows, options, current } = await everyJudge(chooser);
  return settled(chooser, rows, () => chooser.terminal.chooseOrBack(TITLE, options, current));
}

function withKept(rows: Row[], kept: JudgeSetting | undefined): Row[] {
  if (kept === undefined || rows.some(({ value }) => value === shownJudge(kept))) return rows;
  const value = shownJudge(kept);
  const label = kept === "automatic" ? AUTOMATIC.label : value;
  return [{ kind: "judge", value, label, hint: "current", judge: kept }, ...rows];
}

async function answered(chooser: Chooser, rows: Row[], { title, keeps }: { title: string; keeps?: string }) {
  const column = Math.max(...rows.map(({ label }) => Bun.stringWidth(label)));
  const options = rows.map(({ value, label, hint }) => ({ value, label, hint, column }));
  const judge = await settled(chooser, rows, () => chooser.terminal.chooseOrFirst(title, options, { keeps }));
  return judge!;
}

type Asked = { title: string; isKept?: boolean };

export async function judgeStep(chooser: Chooser, provider: string, { title, isKept = false }: Asked) {
  const { settings, terminal } = chooser;
  const kept = isKept ? await settings.savedJudge() : undefined;
  const rows = withKept(await judgeRows(chooser, provider), kept);
  const keeps = kept === undefined ? undefined : shownJudge(kept);
  const judge = await answered(chooser, rows, { title, keeps });
  await settings.saveJudge(judge);
  terminal.note(`Judge model: ${shownJudge(judge)} · ${spelled("settings")} judge-model changes it`);
}

export const JUDGE_QUESTION = "Who checks commands before they run?";

export async function askJudge(chooser: Chooser, { provider }: ModelChoice) {
  const { settings, terminal } = chooser;
  if (!terminal.opensScreens || isForeground() === false) return;
  if (!(await settings.isOn("ask-first")) || (await settings.savedJudge()) !== undefined) return;
  using _keyboard = terminal.holdKeyboard();
  await judgeStep(chooser, provider, { title: JUDGE_QUESTION });
}
