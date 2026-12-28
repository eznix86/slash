import type { EntryId } from "~/agent/conversation.ts";
import type { AnswerOptions } from "~/commands/run/answer-in-terminal.ts";
import type { Opened } from "~/commands/run/opened.ts";
import type { Claim } from "~/commands/run/claim.ts";
import type { RunOptions } from "~/commands/command-line/action.ts";
import type { ModelChoice } from "~/config/settings.ts";
import type { Place } from "~/sessions/place.ts";
import type { Draft } from "~/tasks/protocol.ts";
import type { TaskRecord } from "~/tasks/record.ts";

export type Present = { place: Place; options: RunOptions; sessionId: string } & (
  { kind: "here"; claim: Claim } | { kind: "hosted"; task: number }
);

export type Turn = Pick<AnswerOptions, "unfinished" | "prompt" | "ran" | "beforePrompt">;

export type Stay = Opened & {
  present: Present;
  arrival: Turn;
  draft?: Draft;
  seen?: EntryId;
  schedules: "announced" | "silent";
  leftFinished?: () => void;
};

export type Shows = "nothing" | "conversation";

export type Visit =
  | {
      kind: "session";
      claim: Claim;
      options: RunOptions;
      model?: ModelChoice;
      shows: Shows;
      seen?: EntryId;
      draft?: Draft;
      onArrival?: () => void;
      leftFinished?: () => void;
      once?: boolean;
    }
  | { kind: "task"; record: TaskRecord }
  | { kind: "back"; stay: Stay };
