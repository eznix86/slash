import { modelForRun } from "~/agent/model-for-run.ts";
import type { App } from "~/app.ts";
import { TRY_NEXT } from "~/auth/connect.ts";
import { askJudge } from "~/models/choose-judge.ts";

export async function startedFirst(app: App) {
  if (!app.terminal.opensScreens || (await app.catalog.connectedIds()).size > 0) return false;
  await askJudge(app, await modelForRun(app, undefined));
  app.terminal.note(TRY_NEXT);
  return true;
}
