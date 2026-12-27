import { type createActivity, QUIET_MS } from "~/console/components/activity.ts";
import type { createStreamedAnswer } from "~/console/components/streamed-answer.ts";
import type { Screen } from "~/console/rendering/screen.ts";

export type AnswerOutputOptions = {
  screen: Screen;
  activity: ReturnType<typeof createActivity>;
  streamed: ReturnType<typeof createStreamedAnswer>;
  details?: { shown: boolean };
  decorated: boolean;
  rendered: boolean;
};

export function createAnswerOutput({ screen, activity, streamed, details, decorated, rendered }: AnswerOutputOptions) {
  let lineOpen = false;

  return {
    thinking(chunk: string) {
      if (decorated) streamed.think(chunk);
    },
    answer(chunk: string) {
      if (rendered) return streamed.append(chunk);
      streamed.finish();
      activity.hide();
      screen.clear();
      lineOpen = !chunk.endsWith("\n");
      process.stdout.write(chunk);
      screen.holdStatus(QUIET_MS);
    },
    endThought() {
      if (details?.shown) streamed.finish();
    },
    textHasFlowedOut: streamed.hasFlowedOut,
    endMessage() {
      streamed.finish();
      if (!lineOpen) return;
      lineOpen = false;
      process.stdout.write("\n");
      screen.holdStatus(QUIET_MS);
    },
  };
}
