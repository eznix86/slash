import { expect, test } from "bun:test";
import { HINT_AFTER_MS, HINT_SHOWN_MS, hintThatItGoesOn, LOOK_AGAIN_MS, STAY_HINT } from "~/commands/run/stay-hint.ts";
import { manualClock } from "~test/support/manual-clock.ts";

function watched() {
  const clock = manualClock();
  const shown: (readonly string[] | undefined)[] = [];
  let isAsking = false;
  const terminal = {
    showHint: (parts: readonly string[] | undefined) => void shown.push(parts),
    isAsking: () => isAsking,
  };
  return {
    clock,
    shown,
    now: () => shown.at(-1),
    ask: (open: boolean) => void (isAsking = open),
    hint: hintThatItGoesOn(terminal, clock),
  };
}

test("the hint comes after 30 seconds of work, and goes after 10", () => {
  const { clock, now } = watched();
  clock.pass(HINT_AFTER_MS - 100);
  expect(now()).toBeUndefined();
  clock.pass(100);
  expect(now()).toEqual(STAY_HINT);
  clock.pass(HINT_SHOWN_MS);
  expect(now()).toBeUndefined();
  expect([HINT_AFTER_MS, HINT_SHOWN_MS]).toEqual([30_000, 10_000]);
});

test("a run shows the hint one time", () => {
  const { clock, shown } = watched();
  clock.pass(HINT_AFTER_MS);
  clock.pass(HINT_SHOWN_MS);
  clock.pass(10 * HINT_AFTER_MS);
  expect(shown.filter(Boolean)).toHaveLength(1);
});

test("while a question is open the hint waits", () => {
  const { clock, shown, now, ask } = watched();
  ask(true);
  clock.pass(HINT_AFTER_MS);
  clock.pass(LOOK_AGAIN_MS);
  expect(shown).toEqual([]);
  ask(false);
  clock.pass(LOOK_AGAIN_MS);
  expect(now()).toEqual(STAY_HINT);
});

test("a run that ends early never shows the hint", () => {
  const { clock, shown, hint } = watched();
  hint[Symbol.dispose]();
  clock.pass(HINT_AFTER_MS);
  expect(shown.filter(Boolean)).toEqual([]);
});
