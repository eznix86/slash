import { basename } from "node:path";
import { modelForRun } from "~/agent/model-for-run.ts";
import type { App } from "~/app.ts";
import type { Claim, ClaimOptions } from "~/commands/run/claim.ts";
import { askJudge } from "~/auth/choose-judge.ts";
import { linkedAgent } from "~/commands/host/linked-agent.ts";
import type { SessionPick } from "~/sessions/choose-session.ts";
import type { Place } from "~/sessions/place.ts";
import { sayBeforeKilled } from "~/support/restore-on-exit.ts";
import { joinHost } from "~/tasks/host-link.ts";
import { startHost } from "~/tasks/start-host.ts";
import { openTaskStore } from "~/tasks/store.ts";

const LOST = "The process that runs the agent ended. The next run finishes the work.";

export async function claimInHost(app: App, place: Place, pick: SessionPick, options: ClaimOptions): Promise<Claim> {
  const { measures, offersWaysOut = false, asksJudge } = options;
  const { terminal } = app;
  const connection = await startHost(openTaskStore(app.home).newSocketPath());
  const joined = await joinHost(
    connection,
    { kind: "start", place: place.kind, session: pick, offersWaysOut, measures, person: terminal.isInteractive },
    {
      intro: terminal.intro,
      warn: terminal.warn,
      lost: () => new Error(LOST),
      unsent: terminal.unsent,
      notSent: (text) => terminal.notSent([text]),
    },
  );
  const endsWithItsClient = sayBeforeKilled(joined.abandon);
  const { session: path, becomesCurrent } = joined.first;
  const id = basename(path);
  return {
    place,
    session: { path, id, becomesCurrent },
    async open({ requestedModel }, { announce }) {
      const model = await modelForRun(app, requestedModel);
      if (asksJudge) await askJudge(app, model);
      const { hasUnfinishedRun, thinking } = await joined.open({ model, announce });
      return linkedAgent(app, joined, {
        session: path,
        model,
        thinking,
        hasUnfinishedRun,
        timedBy: "screen",
        close: () =>
          joined.close().then(
            () => {},
            () => {},
          ),
      });
    },
    async [Symbol.asyncDispose]() {
      using _ = endsWithItsClient;
      await joined.leave();
    },
  };
}
