import type { createActivity } from "~/console/components/activity.ts";
import { createMessage, FRAME_MS, type MessageOptions } from "~/console/components/message.ts";
import type { Screen } from "~/console/rendering/screen.ts";

export type StreamedAnswerOptions = Pick<MessageOptions, "palette" | "details" | "write"> & {
  screen: Screen;
  activity: ReturnType<typeof createActivity>;
  afterFrame: () => void;
  isStill?: () => boolean;
};

export function createStreamedAnswer({ screen, activity, ...options }: StreamedAnswerOptions) {
  const { afterFrame, palette, details, write, isStill = () => false } = options;
  const message = createMessage({ palette, details, now: () => performance.now(), write });
  let frames: Timer | undefined;
  let isHurried = false;

  function stopFrames() {
    clearInterval(frames);
    frames = undefined;
  }

  function drawFrame() {
    if (!message.isWaiting()) return stopFrames();
    if (isStill()) message.catchUp();
    else message.advance();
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
      message.reset();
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
