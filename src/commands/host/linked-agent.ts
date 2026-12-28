import { remoteConversation } from "~/agent/remote-conversation.ts";
import type { App } from "~/app.ts";
import type { Opened } from "~/commands/run/opened.ts";
import { withThinkingKey } from "~/commands/run/saved-switches.ts";
import { wentAway } from "~/commands/tasks/task-words.ts";
import type { ModelChoice } from "~/config/settings.ts";
import type { TimedBy } from "~/console/measurements.ts";
import { describeFailure } from "~/support/interrupt.ts";
import type { HostLink } from "~/tasks/host-link.ts";
import type { Thinking } from "~/tasks/protocol.ts";

const NOTHING_RUNNING = "Nothing is running";

export type Linked = {
  session: string;
  model: ModelChoice;
  thinking: Thinking;
  hasUnfinishedRun: boolean;
  close: () => Promise<void>;
  timedBy: TimedBy;
};

export function linkedAgent(app: App, joined: HostLink, linked: Linked): Opened {
  const { session, model, thinking, hasUnfinishedRun, close, timedBy } = linked;
  const { terminal } = app;
  const remote = remoteConversation({ session, link: joined.link, close });
  return {
    kind: "hosted",
    model,
    timedBy,
    conversation: withThinkingKey(app, { ...remote, hasUnfinishedRun }, { model, thinking }),
    gone: joined.gone,
    sawEnd: joined.sawEnd,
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
