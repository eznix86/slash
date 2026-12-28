import { basename } from "node:path";
import { modelForRun } from "~/agent/model-for-run.ts";
import type { App } from "~/app.ts";
import { claimPlace } from "~/commands/run/place-claim.ts";
import type { Opened } from "~/commands/run/opened.ts";
import { openLocal } from "~/commands/run/prepare-agent.ts";
import { withThinkingKey } from "~/commands/run/saved-switches.ts";
import type { RunOptions } from "~/commands/command-line/action.ts";
import { claimInHost } from "~/commands/host/hosted-claim.ts";
import type { SessionPick } from "~/sessions/choose-session.ts";
import { describePlace, type Place, type PlaceKind } from "~/sessions/place.ts";
import { isJobOfAShell } from "~/support/foreground.ts";
import { askJudge } from "~/auth/choose-judge.ts";
import { clean } from "~/console/rendering/clean.ts";
import { cut } from "~/console/rendering/cut.ts";
import { oneLine } from "~/console/rendering/one-line.ts";
import { currentTab } from "~/sessions/tab.ts";
import { takeForTab } from "~/sessions/tab-sessions.ts";
import type { Measures } from "~/tasks/protocol.ts";
import { HostUnavailable } from "~/tasks/start-host.ts";

const LONGEST_TITLE = 60;
const NO_HOST = "The background process did not start, so ctrl+b is not possible in this run";
const NOT_POSSIBLE = "Ctrl+B is not possible in this run";

export type Claim = AsyncDisposable & {
  place: Place;
  session: { path: string; id: string; becomesCurrent: boolean };
  open: (options: RunOptions, how: { announce: boolean }) => Promise<Opened>;
};

export type ClaimOptions = { measures: Measures; offersWaysOut?: boolean; asksJudge?: boolean };

export async function claimAgent(app: App, kind: PlaceKind, pick: SessionPick, options: ClaimOptions) {
  const place = await describePlace(kind, process.cwd(), app.home);
  const { picked, continues } = await pickForTab(place, pick);
  const claim = await claimPicked(app, place, picked, options);
  if (continues !== undefined) app.terminal.intro(`continues "${cut(oneLine(clean(continues)), LONGEST_TITLE)}"`);
  return claim;
}

async function pickForTab(place: Place, pick: SessionPick): Promise<{ picked: SessionPick; continues?: string }> {
  if (pick.kind !== "current" && pick.kind !== "new") return { picked: pick };
  const tab = currentTab();
  if (!tab) return { picked: pick };
  const { id, continues } = await takeForTab(place, tab, pick.kind);
  return { picked: { kind: "tab", id, isNew: pick.kind === "new" }, continues };
}

async function claimPicked(app: App, place: Place, pick: SessionPick, options: ClaimOptions) {
  const { kind } = place;
  if (!canRunInHost()) return claimHere(app, kind, pick, options);
  try {
    return await claimInHost(app, place, pick, options);
  } catch (error) {
    if (!(error instanceof HostUnavailable)) throw error;
    app.terminal.note(NO_HOST);
    const notPossible = () => app.terminal.notice(NOT_POSSIBLE);
    return claimHere(app, kind, pick, { ...options, sendAway: { send: notPossible, atPrompt: notPossible } });
  }
}

function canRunInHost() {
  return process.stdout.isTTY === true && process.stderr.isTTY === true && isJobOfAShell();
}

type Here = ClaimOptions & Pick<Opened, "sendAway">;

async function claimHere(app: App, kind: PlaceKind, pick: SessionPick, options: Here): Promise<Claim> {
  const { offersWaysOut, sendAway, asksJudge } = options;
  const claim = await claimPlace(app, kind, pick, { offersWaysOut });
  const { path, becomesCurrent } = claim.session;
  return {
    place: claim.place,
    session: { path, becomesCurrent, id: basename(path) },
    async open({ requestedModel, session }, { announce }) {
      const model = await modelForRun(app, requestedModel);
      if (asksJudge) await askJudge(app, model);
      const { thinking, conversation } = await openLocal(app, claim, model, {
        session,
        announce,
        person: app.terminal.isInteractive,
      });
      return { kind: "local", model, conversation: withThinkingKey(app, conversation, { model, thinking }), sendAway };
    },
    async [Symbol.asyncDispose]() {
      claim[Symbol.dispose]();
    },
  };
}
