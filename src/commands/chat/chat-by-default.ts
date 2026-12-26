import type { App } from "~/app.ts";
import type { Action } from "~/commands/command-line/action.ts";
import { isJobOfAShell } from "~/support/foreground.ts";

export async function staysOpen(app: App, { once }: Extract<Action, { kind: "prompt" }>) {
  const isAtAKeyboard = app.terminal.isInteractive && process.stdout.isTTY === true && isJobOfAShell();
  return !once && isAtAKeyboard && app.settings.isOn("chat");
}
