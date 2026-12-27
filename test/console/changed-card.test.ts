import { expect, test } from "bun:test";
import { changedCard } from "~/console/changed-card.ts";
import { createPalette } from "~/console/rendering/palette.ts";
import type { ChangedFiles } from "~/undo/changed-files.ts";

const plain = createPalette({ NO_COLOR: "1" });
const card = (changed: ChangedFiles, columns = 80) =>
  changedCard(changed, { palette: plain, columns, undo: "/ undo" }).split("\n");

const several: ChangedFiles = {
  count: 6,
  lines: { added: 64, removed: 12 },
  isUndoable: true,
  rows: [
    { kind: "changed", path: "src/cart.ts", lines: { added: 22, removed: 8 } },
    { kind: "new", path: "test/cart.test.ts", lines: { added: 40, removed: 0 } },
    { kind: "deleted", path: "old.ts", lines: { added: 0, removed: 4 } },
    { kind: "changed", path: "logo.png" },
    { kind: "notKept", path: "dump.sql" },
  ],
};

const one: ChangedFiles = {
  count: 1,
  lines: { added: 22, removed: 8 },
  isUndoable: true,
  rows: [{ kind: "changed", path: "src/deep/folder/cart.ts", lines: { added: 22, removed: 8 } }],
};

test("several files get a total, a row each and the number left out", () => {
  expect(card(several)).toEqual([
    "● 6 files changed +64 -12 · / undo takes it back",
    "  src/cart.ts +22 -8",
    "  test/cart.test.ts new +40",
    "  old.ts deleted -4",
    "  logo.png",
    "  dump.sql",
    "  … 1 more file",
  ]);
});

test("one file is one row", () => {
  expect(card(one)).toEqual(["● src/deep/folder/cart.ts changed +22 -8 · / undo takes it back"]);
});

test("a narrow window cuts the path from the left and puts undo below", () => {
  const lines = card(one, 30);

  expect(lines).toEqual(["● …lder/cart.ts changed +22 -8", "  / undo takes it back"]);
  expect(Math.max(...lines.map((line) => Bun.stringWidth(line)))).toBeLessThanOrEqual(30);
});

test("undo is not offered when it cannot take everything back", () => {
  expect(card({ ...one, isUndoable: false }).join()).not.toContain("undo");
});

test("a file name cannot send escapes to the screen", () => {
  const rows = [{ kind: "changed", path: "a\x1b[2J\nb" }] as const;

  expect(card({ ...one, rows: [...rows] })).toEqual(["● a b changed · / undo takes it back"]);
});

test("the counts are green and red", () => {
  const colored = changedCard(one, { palette: createPalette({}), columns: 80, undo: "/ undo" });

  expect(colored).toContain("\x1b[38;5;71m+22\x1b[0m");
  expect(colored).toContain("\x1b[38;5;167m-8\x1b[0m");
});

test("a very long path keeps the file name", () => {
  const rows = [{ kind: "changed", path: `${"folder/".repeat(40)}cart.ts` }] as const;

  expect(card({ ...one, rows: [...rows] }, 60)[0]).toContain("/cart.ts changed");
});
