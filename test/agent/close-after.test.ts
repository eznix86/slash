import { expect, test } from "bun:test";
import { CLOSE_WAIT_MS, closeAfter } from "~/agent/close-after.ts";
import { manualClock } from "~test/support/manual-clock.ts";

function closing(close: () => PromiseLike<unknown>) {
  const clock = manualClock();
  const warnings: string[] = [];
  const warn = (message: string) => void warnings.push(message);
  return { clock, warnings, done: closeAfter(new Error("first"), close, { clock, warn }) };
}

test("a slow close tells the error at the limit and is still awaited", async () => {
  const slow = Promise.withResolvers<void>();
  const { clock, warnings, done } = closing(() => slow.promise);
  let isDone = false;
  void done.then(() => void (isDone = true));

  clock.pass(CLOSE_WAIT_MS);
  await Bun.sleep(0);
  expect(warnings).toEqual(["first (still closing the session)"]);
  expect(isDone).toBe(false);

  slow.resolve();
  await done;
});

test("a quick close warns of nothing and leaves no timer", async () => {
  const { clock, warnings, done } = closing(async () => {});

  await done;

  expect(clock.alarmCount()).toBe(0);
  expect(warnings).toEqual([]);
});

test.each([
  ["rejects", () => Promise.reject(new Error("second"))],
  [
    "throws at once",
    (): Promise<void> => {
      throw new Error("second");
    },
  ],
])("a close that %s does not throw", async (_, close) => {
  await expect(closing(close).done).resolves.toBeUndefined();
});
