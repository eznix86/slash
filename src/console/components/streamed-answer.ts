import type { createActivity } from "~/console/components/activity.ts";
import { createMessage, FRAME_MS, type MessageOptions } from "~/console/components/message.ts";
import type { Screen } from "~/console/rendering/screen.ts";

export type StreamedAnswerOptions = Pick<MessageOptions, "palette" | "details" | "write"> & {
  screen: Screen;
  activity: ReturnType<typeof createActivity>;
  afterFrame: () => void;
  onThought: (text: string) => void;
  onFinished: () => void;
};

export function createStreamedAnswer({ screen, activity, ...options }: StreamedAnswerOptions) {
  const { afterFrame, onThought, onFinished, palette, details, write } = options;
  const message = createMessage({ palette, details, now: () => performance.now(), write });
  let frames: Timer | undefined;
  let isHurried = false;

  function stopFrames() {
    clearInterval(frames);
    frames = undefined;
  }

  function drawFrame() {
    if (!message.isWaiting()) return stopFrames();
    message.advance();
    if (!message.hasText()) return;
    activity.hide();
    screen.open(message.block);
    screen.paint();
    afterFrame();
  }

  function flow() {
    if (frames) return;
    drawFrame();
    if (message.isWaiting()) frames = setInterval(drawFrame, FRAME_MS);
  }

  return {
    append(chunk: string) {
      message.append(chunk);
      flow();
    },
    think(chunk: string) {
      message.think(chunk);
      flow();
    },
    hasThought: () => message.thought.unprinted() !== "",
    hasThoughtInReach: () => message.thought.isInReach(),
    takePassedThought: () => message.thought.takePassed(),
    isTooTall: () => screen.overflows(message.block),
    showThought() {
      message.catchUpThought();
      if (!details.shown || !message.hasText()) return;
      activity.hide();
      screen.open(message.block);
      screen.paint();
      afterFrame();
    },
    showAllText() {
      if (!message.hasText()) return;
      message.catchUp();
      screen.open(message.block);
      screen.paint();
    },
    finish() {
      stopFrames();
      if (message.hasText()) {
        message.complete();
        activity.hide();
        screen.open(message.block);
        screen.commit();
      } else if (screen.shows(message.block)) screen.commit();
      if (message.thought.exists()) onThought(message.thought.unprinted());
      message.reset();
      onFinished();
    },
    stopFlowing() {
      isHurried = true;
    },
    async hasFlowedOut() {
      isHurried = false;
      while (frames && !isHurried) await Bun.sleep(FRAME_MS);
    },
  };
}
