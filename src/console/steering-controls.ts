import type { createStreamedAnswer } from "~/console/components/streamed-answer.ts";
import type { Keyboard } from "~/console/prompts/keyboard.ts";
import { clean } from "~/console/rendering/clean.ts";
import type { Screen } from "~/console/rendering/screen.ts";
import type { Report } from "~/console/report.ts";
import type { Send, Steering } from "~/console/steering.ts";

export type SteeringControlsOptions = {
  steering: Steering;
  screen: Screen;
  streamed: ReturnType<typeof createStreamedAnswer>;
  keyboard: Keyboard;
  report: Report;
  drawnOn: NodeJS.WriteStream;
  isInteractive: boolean;
  beforeSend: () => void;
};

export function createSteeringControls(options: SteeringControlsOptions) {
  const { steering, screen, streamed, keyboard, report, drawnOn, isInteractive, beforeSend } = options;

  return {
    showSent(text: string) {
      streamed.finish();
      steering.taken(text);
      report.sent(clean(text));
    },
    showNotice(lines: string[]) {
      streamed.finish();
      report.aside(clean(lines.join("\n")));
    },
    showQueued: steering.showQueued,
    showBeside: steering.showBeside,
    isQueued: steering.isQueued,
    openSteering(send: Send, sendNow: () => void) {
      if (isInteractive) {
        steering.accept((text, mode) => {
          beforeSend();
          send(text, mode);
        }, sendNow);
      }
      drawnOn.on("resize", screen.paint);
      return {
        isDrafting: steering.isDrafting,
        draftClosed: steering.draftClosed,
        close: steering.close,
        [Symbol.dispose]() {
          drawnOn.off("resize", screen.paint);
          steering.stop();
          steering.showQueued([]);
        },
      };
    },
    interrupt() {
      streamed.stopFlowing();
      steering.stop();
    },
    countRun: steering.countRun,
    notSent(texts: string[]) {
      report.note(clean(texts.map((text) => `Not sent: ${text}`).join("\n")));
    },
    giveBack(text: string) {
      const notRun = keyboard.giveBack(text);
      if (notRun !== undefined) report.note(clean(`Not run: ${notRun}`));
    },
  };
}
