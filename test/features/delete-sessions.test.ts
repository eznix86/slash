import { expect, setDefaultTimeout, test } from "bun:test";
import { readdir } from "node:fs/promises";
import { AGAIN, close, press, useSessions } from "~test/support/delete-sessions.ts";

setDefaultTimeout(30_000);
const FOOTER = "↑↓ select · type to filter · enter confirm · esc cancel · x delete";
const UP = "\x1b[A";
const DOWN = "\x1b[B";
const { directory, sessions, left, listing } = useSessions();

test.each([
  ["x", "x", "x"],
  ["Backspace", "\x7f", "\x7f"],
  ["Delete", "\x1b[3~", "\x1b[3~"],
  ["x then Backspace", "x", "\x7f"],
])("%s twice deletes the marked session and the list stays open on the next row", async (_, first, second) => {
  const [one, , three] = await sessions("one", "two", "three");
  const run = await listing();
  expect(run.display()).toContain(FOOTER);
  await press(run, DOWN, first);
  expect(run.display()).toContain(`› two     ${AGAIN}`);
  expect(await left()).toHaveLength(3);
  await press(run, second);
  await run.shows("Deleted: two");
  expect(run.display()).toContain("› one     just now · 2 messages");
  expect(run.display()).toContain("Deleted: two\n\n" + FOOTER);
  expect(run.display()).not.toContain(AGAIN);
  expect(await left()).toEqual([one!, three!]);
  expect(await readdir(directory())).not.toContainEqual(expect.stringContaining(".deleted"));
  await close(run);
});

test("any other key takes the mark away, and x with more text is a filter", async () => {
  await sessions("fix xylophone", "write docs");
  const run = await listing();
  await press(run, "x", DOWN);
  expect(run.display()).not.toContain(AGAIN);
  expect(run.display()).toContain("› fix xylophone");
  await press(run, UP, "x", "y");
  expect(run.display()).toContain("Filter: xy\n› fix xylophone");
  await press(run, "x", "\x7f", "\x7f", "\x7f");
  expect(run.display()).not.toContain("Filter:");
  expect(run.display()).not.toContain(AGAIN);
  await press(run, "\x7f");
  expect(run.display()).toContain(AGAIN);
  await press(run, "d");
  expect(run.display()).not.toContain(AGAIN);
  expect(run.display()).toContain("Filter: d\n");
  expect(await left()).toHaveLength(2);
  await close(run);
});
