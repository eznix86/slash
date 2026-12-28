import { expect, test } from "bun:test";
import type { Key } from "~/console/prompts/keys.ts";
import { type UndoPages, undoPrompt } from "~/console/prompts/undo-prompt.ts";
import { createPalette } from "~/console/rendering/palette.ts";

const PAGES: UndoPages = {
  start: "undo",
  empty: "Nothing to undo",
  undo: {
    title: "Undo the last run · just now · fix",
    rows: [
      { what: "changed", path: "a.ts", detail: "+1", kind: "ready" },
      {
        what: "changed",
        path: "b.ts",
        detail: "changed since",
        effect: "will be overwritten",
        kind: "doubted",
      },
    ],
    notes: [],
    passes: false,
    hasOlder: false,
  },
};

const key = (text: string): Key => ({ name: "text", text });

function prompt(pages = PAGES) {
  const made = undoPrompt(pages, createPalette({ NO_COLOR: "1" }), () => 40);
  return { ...made, shown: () => Bun.stripANSI(made.lines(80).join("\n")) };
}

test("a file changed since is left alone until i includes it", () => {
  const list = prompt();
  expect(list.shown()).toContain("b.ts  changed since, left alone");
  expect(list.shown()).toContain("enter puts 1 file back · i includes files left alone · esc closes");
  list.press(key("i"));
  expect(list.shown()).toContain("changed since, will be overwritten");
  expect(list.press({ name: "enter" })).toEqual({
    answer: { kind: "apply", page: "undo", includesChanged: true },
  });
});

test("esc closes and enter does nothing when no file is left to put back", () => {
  const list = prompt({ start: "undo", empty: "Nothing to undo" });
  expect(list.shown()).toBe("Nothing to undo\n\nesc closes");
  expect(list.press({ name: "enter" })).toBeUndefined();
  expect(list.press({ name: "escape" })).toEqual({ answer: { kind: "close" } });
});

test("a list with nothing to put back goes to the run before on enter", () => {
  const rows: UndoPages["undo"] = {
    title: "Undo the last run",
    rows: [{ what: "changed", path: "a.ts", detail: "already as before", kind: "leftAlone" }],
    notes: [],
    passes: true,
    hasOlder: true,
  };
  const list = prompt({ start: "undo", empty: "Nothing to undo", undo: rows });
  expect(list.shown()).toContain("enter goes to the run before · esc closes");
  expect(list.press({ name: "enter" })).toEqual({
    answer: { kind: "apply", page: "undo", includesChanged: false },
  });
});

test("a list with only doubtful files offers the run before with o", () => {
  const row = { what: "changed", path: "a.ts", detail: "changed since", effect: "will be overwritten" };
  const rows: UndoPages["undo"] = {
    title: "Undo the last run",
    rows: [{ ...row, kind: "doubted" }],
    notes: [],
    passes: false,
    hasOlder: true,
  };
  const list = prompt({ start: "undo", empty: "Nothing to undo", undo: rows });
  expect(list.shown()).toContain("i includes files left alone · o goes to the run before · esc closes");
  expect(list.press(key("o"))).toEqual({ answer: { kind: "older" } });
});
