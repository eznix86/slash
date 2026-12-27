import { spelled } from "~/config/name.ts";
import { type JudgeSetting, type ModelChoice, modelKey, type Settings } from "~/config/settings.ts";
import type { Terminal } from "~/console/terminal.ts";
import { judgeModels, judgeOf, type JudgeSource, type JudgingModel } from "~/models/judge-models.ts";
import { isForeground } from "~/support/foreground.ts";
import { Interrupted } from "~/support/interrupt.ts";

type Chooser = JudgeSource & { settings: Settings; terminal: Terminal };

type Row = { value: string; label: string; hint: string; judge: JudgeSetting | "another" };

const ALWAYS_ASK = { value: "ask", label: "Always ask me", hint: "no model checks", judge: "ask" } as const;

const ANOTHER = { value: "another", label: "Another model…", hint: "", judge: "another" } as const;

export const shownJudge = (judge: JudgeSetting) => (typeof judge === "object" ? modelKey(judge) : judge);

export async function chooseJudge({ catalog, testedClassifiers, settings, terminal }: Chooser): Promise<JudgeSetting> {
  const models = await judgeModels({ catalog, testedClassifiers });
  const options = [
    { value: "automatic", label: "Automatic" },
    { value: ALWAYS_ASK.value, label: ALWAYS_ASK.label, hint: ALWAYS_ASK.hint },
    ...models.map(({ key, label }) => ({ value: key, label, hint: key })),
  ];
  const current = shownJudge((await settings.savedJudge()) ?? "automatic");
  const chosen = await terminal.choose("Choose the model that judges commands", options, current);
  return models.find(({ key }) => key === chosen)?.choice ?? (chosen === "ask" ? "ask" : "automatic");
}

function rowOf({ testedClassifiers }: JudgeSource, { model }: JudgingModel, hint: string): Row {
  const choice: ModelChoice = { provider: model.provider, modelId: model.id };
  const tested = testedClassifiers.find((one) => modelKey(one) === modelKey(choice));
  return { value: modelKey(choice), label: tested?.shortName ?? model.name, hint, judge: choice };
}

async function judgeRows(source: JudgeSource, provider: string): Promise<Row[]> {
  const { catalog } = source;
  const own = await judgeOf(source, provider);
  const others: Row[] = [];
  for (const id of await catalog.connectedIds()) {
    const judge = id === provider ? undefined : await judgeOf(source, id);
    if (!judge || (own && judge.kind !== "classifier")) continue;
    const name = catalog.models.getProvider(id)?.name ?? id;
    others.push(rowOf(source, judge, own ? `through ${name}, faster` : `commands go to ${name}`));
  }
  if (!own) return [ALWAYS_ASK, ...others, ANOTHER];
  const recommended = rowOf(source, own, "your provider, nothing goes to another company");
  return [recommended, ...others, ALWAYS_ASK, ANOTHER];
}

async function answered(chooser: Chooser, rows: Row[]): Promise<JudgeSetting> {
  const column = Math.max(...rows.map(({ label }) => Bun.stringWidth(label)));
  const options = rows.map(({ value, label, hint }) => ({ value, label, hint, column }));
  for (;;) {
    const chosen = await chooser.terminal.chooseOrFirst("Who checks commands before they run?", options);
    const { judge } = rows.find(({ value }) => value === chosen)!;
    if (judge !== "another") return judge;
    try {
      return await chooseJudge(chooser);
    } catch (error) {
      if (!(error instanceof Interrupted)) throw error;
    }
  }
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
