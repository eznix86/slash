import { expect, setDefaultTimeout, test } from "bun:test";
import { AGAIN, close, press, useSessions } from "~test/support/delete-sessions.ts";

setDefaultTimeout(30_000);
const DOWN = "\x1b[B";
const { sessions, left, listing } = useSessions();

test("keys in one read, a paste, a quick second press and a held key delete nothing", async () => {
  await sessions("one", "two");
  const run = await listing();
  await press(run, "\x7f\x7f", DOWN, "\x1b[3~\x1b[3~\x1b[3~", DOWN);
  await press(run, "\x1b[200~x\x1b[201~", "\x7f", "\x1b[200~xx\x1b[201~", "\x7f", "\x7f");
  expect(await left()).toHaveLength(2);
  run.type("x");
  await Bun.sleep(30);
  await press(run, "x");
  expect(run.display()).toContain(AGAIN);
  await press(run, DOWN);
  for (const key of ["x", "\x7f", "\x1b[3~"]) {
    run.type(key);
    await Bun.sleep(500);
    for (let repeat = 0; repeat < 15; repeat++) {
      run.type(key);
      await Bun.sleep(40);
    }
    await Bun.sleep(300);
    expect(await left()).toHaveLength(2);
    await press(run, DOWN);
  }
  await close(run);
});

test("deleting the last session closes the list with a line", async () => {
  await sessions("only");
  const run = await listing();
  await press(run, "x", "x");
  expect(await run.child.exited).toBe(0);
  expect(run.display()).toBe("Deleted: only · no sessions left");
  expect(await left()).toEqual([]);
});
