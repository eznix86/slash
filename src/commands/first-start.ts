import { modelForRun } from "~/agent/model-for-run.ts";
import type { App } from "~/app.ts";
import { TRY_NEXT } from "~/auth/connect.ts";
import { runGuide } from "~/auth/guide.ts";
import { isForeground } from "~/support/foreground.ts";

export async function startedFirst(app: App) {
  const { catalog, settings, terminal } = app;
  if (!terminal.opensScreens) return false;
  const isUnconnected = (await catalog.connectedIds()).size === 0;
  if (!isUnconnected && (await settings.setupState()) !== "started") return false;
  if (isForeground() !== false) {
    await terminal.askBackground();
    await runGuide(app, "first");
    terminal.note(`\n${TRY_NEXT}`);
    return true;
  }
  if (!isUnconnected) return false;
  await modelForRun(app, undefined);
  terminal.note(TRY_NEXT);
  return true;
}
