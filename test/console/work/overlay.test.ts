import { expect, jest, test } from "bun:test";
import { EventEmitter } from "node:events";
import type { Keyboard } from "~/console/prompts/keyboard.ts";
import { createPalette } from "~/console/rendering/palette.ts";
import { createOverlay } from "~/console/work/overlay.ts";

test("a window that is being resized is drawn anew once, when it rests", () => {
  jest.useFakeTimers();
  try {
    let columns = 80;
    let redrawn = 0;
    const resizes = new EventEmitter();
    const unheld = { [Symbol.dispose]() {} };
    const overlay = createOverlay({
      keyboard: { hold: () => unheld, capture: () => unheld } as unknown as Keyboard,
      palette: createPalette({ NO_COLOR: "1" }),
      write: () => {},
      size: () => ({ columns, rows: 20 }),
      resizes: resizes as NodeJS.WriteStream,
      leaveMain: () => unheld,
      news: () => undefined,
      left: () => {},
    });
    overlay.open({ lines: () => [], press() {}, open: () => unheld, redraw: () => void redrawn++ });
    for (columns of [70, 60, 50]) {
      resizes.emit("resize");
      jest.advanceTimersByTime(30);
    }
    expect(redrawn).toBe(0);
    jest.advanceTimersByTime(100);
    expect(redrawn).toBe(1);
    overlay.close();
  } finally {
    jest.useRealTimers();
  }
});
