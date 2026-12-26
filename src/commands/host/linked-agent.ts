import type { Conversation } from "~/agent/conversation.ts";
import { remoteConversation } from "~/agent/remote-conversation.ts";
import type { App } from "~/app.ts";
import type { Opened } from "~/commands/run/opened.ts";
import { withThinkingKey } from "~/commands/run/saved-switches.ts";
import { wentAway } from "~/commands/tasks/task-words.ts";
import type { ModelChoice } from "~/config/settings.ts";
import { type Measurements, measureProcess } from "~/console/measurements.ts";
import { describeFailure } from "~/support/interrupt.ts";
import type { HostLink } from "~/tasks/host-link.ts";
import type { Measures, Thinking } from "~/tasks/protocol.ts";

const NOTHING_RUNNING = "Nothing is running";

export type Linked = {
  session: string;
  model: ModelChoice;
  thinking: Thinking;
  hasUnfinishedRun: boolean;
  close: () => Promise<void>;
  timedHere?: Measures;
};

export function linkedAgent(app: App, joined: HostLink, linked: Linked): Opened {
  const { session, model, thinking, hasUnfinishedRun, close, timedHere } = linked;
  const { terminal } = app;
  const hosted = remoteConversation({ session, link: joined.link, close });
  const remote = timedHere ? timedInThisProcess(hosted, timedHere) : hosted;
  return {
    kind: "hosted",
    model,
    conversation: withThinkingKey(app, { ...remote, hasUnfinishedRun }, { model, thinking }),
    gone: joined.gone,
    sendAway: {
      send(leaving) {
        joined.background(leaving, wentAway).catch((error: unknown) => {
          if (leaving.pending !== undefined) terminal.notSent([leaving.pending]);
          terminal.fail(describeFailure(error));
        });
      },
      atPrompt: () => terminal.notice(NOTHING_RUNNING),
    },
  };
}

function timedInThisProcess(hosted: Conversation, measures: Measures): Conversation {
  let since: Measurements | undefined;
  return {
    ...hosted,
    async markFigures() {
      if (measures === "turns") since = measureProcess();
      await hosted.markFigures();
    },
    async figures() {
      const { measured, ...figures } = await hosted.figures();
      return { ...figures, measured: measured && { ...measured, seconds: measureProcess(since).seconds } };
    },
  };
}
