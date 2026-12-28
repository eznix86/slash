import type { App } from "~/app.ts";
import { runGuide } from "~/auth/guide.ts";
import { spelled } from "~/config/name.ts";
import { isForeground } from "~/support/foreground.ts";

export async function setupCommand(app: App) {
  if (!app.terminal.opensScreens || isForeground() === false) {
    const other = `${spelled("settings")} <name> <value>`;
    throw new Error(`${spelled("setup")} needs a terminal. Change one setting with ${other}.`);
  }
  await runGuide(app, "again");
}
