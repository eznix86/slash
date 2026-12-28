import type { Provider } from "@earendil-works/pi-ai/models";
import { JUDGE_QUESTION, judgeStep, type Offering } from "~/auth/choose-judge.ts";
import { providerOptions } from "~/auth/choose-provider.ts";
import { authenticate, type SignIn } from "~/auth/connect.ts";
import { mainStep } from "~/auth/guide-main.ts";
import { kindSteps } from "~/auth/guide-models.ts";
import { spelled } from "~/config/name.ts";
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
  const titled = (step: number, title: string) => `${step} of ${checks ? 6 : 5}  ${title}`;
  await providerStep(app, visit, titled(1, "Connect a provider"));
  const main = await mainStep(app, visit, titled(2, "Your main model"));
  await kindSteps(app, { visit, main, titled });
  if (checks && (visit === "again" || !(await isJudgeSet(app)))) {
    await judgeStep(app, main.provider, { title: titled(6, JUDGE_QUESTION), isKept: visit === "again" });
  }
  await settings.saveSetup("done");
  terminal.note(`${spelled("setup")} runs this guide again`);
  terminal.note(`${spelled("settings")} has the rest: chat, notifications, cost limit and more`);
}

async function providerStep(app: Guided, visit: Visit, title: string) {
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
      ? await terminal.chooseOrFirst(title, [keep, ...options], { keeps: KEEP })
      : await terminal.choose(title, options);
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

async function isJudgeSet({ settings, catalog }: Guided) {
  const judge = await settings.savedJudge();
  if (typeof judge !== "object") return judge !== undefined;
  return (await catalog.connectedIds()).has(judge.provider);
}
