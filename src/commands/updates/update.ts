import type { App } from "~/app.ts";
import { abortOnCtrlC, describeFailure, Interrupted, pressCtrlC } from "~/support/interrupt.ts";
import { releaseSources } from "~/updates/releases.ts";
import { type Outcome, type Updating, updateNow } from "~/updates/updates.ts";

export const OWN_BUILD = "This is your own build of slash, so it does not update itself.";

export function updatingOf({ program, home, clock }: App): Updating | undefined {
  return program && { program, directory: home.directory, sources: releaseSources(), now: clock.now };
}

function sentenceOf({ kind, version }: Outcome) {
  switch (kind) {
    case "newest":
      return `slash ${version} is the newest version.`;
    case "installed":
      return `slash ${version} is installed. The next / uses it.`;
    case "out":
      return `slash ${version} is out.`;
    default:
      return kind satisfies never;
  }
}

export async function updateCommand(app: App) {
  const updating = updatingOf(app);
  const { terminal } = app;
  if (!updating) return terminal.note(OWN_BUILD);
  const outcome = await showingDownload(app, updating);
  terminal.note(sentenceOf(outcome));
  if (outcome.kind === "installed") terminal.showUpdate({ kind: "ready", version: outcome.version });
}

export async function updateInChat(app: App) {
  try {
    await updateCommand(app);
  } catch (error) {
    if (!(error instanceof Interrupted)) app.terminal.fail(describeFailure(error));
  }
}

async function showingDownload({ terminal }: App, updating: Updating) {
  const aborting = new AbortController();
  using _cursor = terminal.hideCursor();
  using _keys = terminal.watchKeys("kept");
  using _escape = terminal.onStop(() => pressCtrlC(process.pid));
  await using _interrupt = abortOnCtrlC(async () => aborting.abort());
  terminal.startRun(Date.now());
  let shown: string | undefined;
  function downloading(version: string, share: number | undefined) {
    const word = `Downloading slash ${version}`;
    if (!terminal.isInteractive) {
      if (shown === undefined) terminal.note(word);
      shown = word;
      return;
    }
    const next = share === undefined ? word : `${word} ${Math.floor(share * 100)}%`;
    if (next === shown) return;
    shown = next;
    terminal.standBy({ word: next, asides: ["esc stops"] });
  }
  try {
    return await updateNow(updating, { signal: aborting.signal, downloading });
  } catch (error) {
    if (aborting.signal.aborted) throw new Interrupted();
    throw error;
  } finally {
    terminal.standBy(undefined);
    terminal.rest();
  }
}
