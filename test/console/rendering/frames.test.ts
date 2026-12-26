import { expect, test } from "bun:test";
import { createSurface } from "~test/support/surface.ts";

test("a line printed while a status is live is erased, printed and redrawn in one write", async () => {
  const { emulator, screen, activity, frames } = createSurface();
  activity.show({ word: "Working" });
  await Bun.sleep(200);
  const before = frames.length;
  screen.print("prompt", "› sent");
  activity.hide();
  expect(frames.length - before).toBe(1);
  expect(emulator.text()).toMatch(/› sent\n\n. Working/);
});
