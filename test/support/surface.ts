import { createActivity } from "~/console/components/activity.ts";
import { createMessage } from "~/console/components/message.ts";
import { createPalette } from "~/console/rendering/palette.ts";
import { createScreen } from "~/console/rendering/screen.ts";
import { createToolGroup } from "~/console/components/tool-group.ts";
import { emulateScreen } from "~test/support/screen.ts";

export function createSurface({ columns = 40, rows = 12, colors = false } = {}) {
  const emulator = emulateScreen({ columns, rows });
  const window = { columns, rows };
  const clock = { now: 0 };
  const frames: string[] = [];
  const texts: string[] = [];
  const palette = createPalette(colors ? {} : { NO_COLOR: "1" });
  const screen = createScreen({
    write: (frame) => {
      frames.push(frame);
      emulator.write(frame);
      texts.push(emulator.text());
    },
    size: () => window,
    status: (width) => activity.line(width),
  });
  const activity = createActivity({ repaint: () => screen.paint(), palette });
  const message = createMessage({ palette, details: { shown: false }, now: () => clock.now });
  const details = { shown: false };
  const tools = createToolGroup(palette, { details });
  return { emulator, window, clock, frames, texts, screen, activity, message, tools, details };
}
