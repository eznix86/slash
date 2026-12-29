import type { App } from "~/app.ts";
import type { Action } from "~/commands/command-line/action.ts";
import { BLOCKED, GRANT_WORDS, type Offered, RULE_WORDS, sandboxRows, WHERE_WORDS } from "~/commands/sandbox/rows.ts";
import { type SandboxState, sandboxStore } from "~/commands/sandbox/state.ts";
import { screenChanges } from "~/commands/screen-changes.ts";
import { underHome } from "~/config/home.ts";
import type { SandboxKey } from "~/console/prompts/sandbox-list.ts";
import { clean } from "~/console/rendering/clean.ts";
import { describePlace, type Place } from "~/sessions/place.ts";
import { Interrupted } from "~/support/interrupt.ts";
import { messageOf } from "~/support/message-of.ts";

const REFRESH_MS = 1000;

export async function sandboxCommand(app: App, { place: kind, atBlocked }: Extract<Action, { kind: "sandbox" }>) {
  const place = await describePlace(kind, process.cwd(), app.home);
  if (app.terminal.opensScreens) return showSandbox(app, place, { atBlocked });
  const store = sandboxStore(app, place);
  await store.check();
  print(app, await store.read(), atBlocked);
}

function print({ terminal }: App, state: SandboxState, onlyBlocked: boolean) {
  for (const warning of state.warnings) terminal.warn(warning);
  const line = (...fields: (string | number)[]) =>
    process.stdout.write(`${fields.map((field) => clean(String(field)).replace(/\s+/g, " ")).join("\t")}\n`);
  if (!onlyBlocked) line("sandbox", "", state.mode, "", "");
  if (!onlyBlocked && state.hint !== undefined) terminal.note(state.hint);
  for (const { kind, place, task, count } of state.blocked) {
    const where = task === undefined ? WHERE_WORDS.folder : `task ${task}`;
    line(kind, kind === "connect" ? place : underHome(place), "blocked", where, count);
  }
  if (!onlyBlocked) {
    for (const { list, written, where } of state.rules) {
      const kind = list === "allow" || list === "deny" ? "site" : "file";
      line(kind, written, RULE_WORDS[list], WHERE_WORDS[where], "");
    }
    for (const { kind, value } of state.granted) {
      const place = kind === "site" ? value : underHome(value);
      line(kind === "site" ? "site" : "file", place, GRANT_WORDS[kind], WHERE_WORDS.all, "");
    }
  }
  terminal.insteadOfList(underHome("Change the rules in the sandbox.json files"));
}

export async function showSandbox(app: App, place: Place, { atBlocked = false } = {}) {
  const store = sandboxStore(app, place);
  const changes = screenChanges();
  let state = await store.read();
  let rows: Offered[] = [];
  let said: string | undefined;

  const failed = (error: unknown) => void (said = messageOf(error));

  function draw() {
    rows = sandboxRows({ store, state, folder: place.cwd, now: Date.now() });
  }

  async function reload() {
    state = await store.read();
    draw();
    void store.check().catch(failed);
  }

  draw();
  void store.check().catch(failed);
  const source = {
    rows: () => rows,
    warnings: () => state.warnings,
    said: () => said,
    press({ id }: { id: string }, key: SandboxKey) {
      const choice = rows.find((row) => row.id === id)?.run[key];
      if (!choice) return;
      changes.add(async () => {
        await choice.does();
        said = choice.said;
        await reload();
      }, failed);
    },
  };
  const at = atBlocked ? rows.find((row) => row.group === BLOCKED)?.id : undefined;
  const polling = setInterval(() => changes.add(reload, failed), REFRESH_MS);
  try {
    using _keyboard = app.terminal.holdKeyboard();
    await app.terminal.editSandbox(source, at, changes.paintWith);
  } catch (error) {
    if (!(error instanceof Interrupted)) throw error;
  } finally {
    clearInterval(polling);
    await changes.close();
  }
}
