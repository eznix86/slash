import { expect, test } from "bun:test";
import { STAY_HINT } from "~/commands/run/stay-hint.ts";
import { createHint } from "~/console/components/hint.ts";

const rowsAt = (columns: number) => {
  const hint = createHint(() => {});
  hint.show(STAY_HINT);
  return hint.rows(columns);
};

test("the hint is one line when the terminal is wide", () => {
  expect(rowsAt(120)).toEqual([
    "still working · you can close the terminal, it goes on · ctrl+b gives your shell back",
  ]);
});

test("on 80 columns the hint breaks between its parts, and nothing is cut", () => {
  expect(rowsAt(80)).toEqual([
    "still working · you can close the terminal, it goes on",
    "ctrl+b gives your shell back",
  ]);
});
