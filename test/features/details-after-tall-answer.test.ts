import { expect, setDefaultTimeout, test } from "bun:test";
import { CTRL_O, count, finished, start } from "~test/support/details-run.ts";

setDefaultTimeout(20_000);

test("a late ctrl+o during an answer taller than the window prints after it", async () => {
  const run = start("aftertall");
  await run.shows("token900 ");
  run.type(CTRL_O);
  const screen = await finished(run);
  expect(count(screen, "token0 ")).toBe(1);
  expect(count(screen, "│ kept-output")).toBe(1);
  expect(screen.indexOf("│ kept-output")).toBeGreaterThan(screen.indexOf("token999"));
});
