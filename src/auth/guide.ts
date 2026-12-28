import type { Provider } from "@earendil-works/pi-ai/models";
import { inspectorStep, PACKAGES_ABOUT, PACKAGES_QUESTION } from "~/auth/choose-inspector.ts";
import { JUDGE_ABOUT, JUDGE_QUESTION, judgeStep, type Offering } from "~/auth/choose-judge.ts";
import { providerOptions } from "~/auth/choose-provider.ts";
import { authenticate, type SignIn } from "~/auth/connect.ts";
import { mainStep } from "~/auth/guide-main.ts";
import { kindSteps } from "~/auth/guide-models.ts";
import { type Heading, sayReady, sayStopped } from "~/auth/guide-summary.ts";
import type { JudgeName } from "~/config/setting-table.ts";
import type { ModelChoice } from "~/config/settings.ts";
import { clean } from "~/console/rendering/clean.ts";
import { listModels } from "~/models/choose-default.ts";
import { describeFailure, Interrupted } from "~/support/interrupt.ts";

export type Guided = SignIn & Offering & { mainTable: readonly ModelChoice[] };

export type Visit = "first" | "again";

const KEEP = "";

export async function runGuide(app: Guided, visit: Visit) {
  const { settings, terminal } = app;
  using _keyboard = terminal.holdKeyboard();
  if (visit === "first") await settings.saveSetup("started");
  const checks = await settings.isOn("ask-first");
  const inspects = await settings.isOn("inspect");
  try {
    await guideSteps(app, { visit, checks, inspects });
  } catch (error) {
    await sayStopped(app, { visit, checks, inspects });
    throw error;
  }
  await settings.saveSetup("done");
  await sayReady(app, { checks, inspects });
}

type Guiding = { visit: Visit; checks: boolean; inspects: boolean };

async function guideSteps(app: Guided, { visit, checks, inspects }: Guiding) {
  const total = 5 + Number(checks) + Number(inspects);
  const titled = (step: number, title: string) => `${step} of ${total}  ${title}`;
  const provider = { title: titled(1, "Connect a provider"), about: "The service that runs the models" };
  await providerStep(app, visit, provider);
  const own = { title: titled(2, "Your main model"), about: "Answers you and does the work" };
  const main = await mainStep(app, visit, own);
  await kindSteps(app, { visit, main, titled });
  if (checks && (visit === "again" || !(await isSet(app, "judge-model")))) {
    const heading = { title: titled(6, JUDGE_QUESTION), about: JUDGE_ABOUT };
    await judgeStep(app, main.provider, { ...heading, isKept: visit === "again", isGuided: true });
  }
  if (inspects && (visit === "again" || !(await isSet(app, "inspect-model")))) {
    const heading = { title: titled(total, PACKAGES_QUESTION), about: PACKAGES_ABOUT };
    await inspectorStep(app, main.provider, { ...heading, isKept: visit === "again" });
  }
}

async function providerStep(app: Guided, visit: Visit, { title, about }: Heading) {
  const { catalog, terminal } = app;
  if (visit === "first") {
    if ((await listModels(app)).length > 0) return;
    terminal.showLogo();
  }
  for (;;) {
    const options = await providerOptions(catalog);
    const keep = { value: KEEP, label: "Keep the connected providers", hint: "" };
    const offersKeep = visit === "again" && (await catalog.connectedIds()).size > 0;
    const id = offersKeep
      ? await terminal.chooseOrFirst(title, [keep, ...options], { about, keeps: KEEP })
      : await terminal.chooseAbout(title, options, { about });
    const provider = id === KEEP ? undefined : catalog.models.getProvider(id)!;
    if (provider && !(await signedIn(app, provider))) continue;
    if ((await listModels(app)).length > 0) return;
    terminal.note(`${provider?.name ?? "No connected provider"} offers no model to chat with. Choose a provider.`);
  }
}

async function signedIn(app: Guided, provider: Provider) {
  try {
    await authenticate(app, provider);
    return true;
  } catch (error) {
    if (error instanceof Interrupted) throw error;
    app.terminal.note(`${provider.name} is not connected: ${clean(describeFailure(error))}`);
    return false;
  }
}

async function isSet({ settings, catalog }: Guided, name: JudgeName) {
  const judge = await settings.savedJudge(name);
  if (typeof judge !== "object") return judge !== undefined;
  return (await catalog.connectedIds()).has(judge.provider);
}
