import { expect, test } from "bun:test";
import { outcomeOf } from "~/agent/transcript/entries.ts";
import { hasDetail, renderToolGroup, type ToolCall } from "~/console/components/tool-group.ts";
import { createPalette } from "~/console/rendering/palette.ts";

const plain = createPalette({ NO_COLOR: "1" });

const edit = (lines: string[]): ToolCall => ({
  id: "1",
  name: "edit",
  args: { path: "cart.ts" },
  state: "done",
  changes: { added: 1, removed: 1, lines, dropped: 0 },
});

const rows = (call: ToolCall, { isShown = false, columns = 60 } = {}) =>
  renderToolGroup([call], columns, plain, { isShown });

const CONTEXT = [1, 2, 3, 4].map((at) => `  ${at} before`);
const CHANGE = ["- 5 old", "+ 5 \tnew", "  6 after", "    ...", " 20 far"];

test("an edit shows its changed lines with the number before the sign", () => {
  expect(rows(edit(["  41 keep", "- 42   old", "+ 42   new"]))).toEqual([
    "● Edited cart.ts +1 -1",
    "│  41   keep",
    "│  42 -   old",
    "│  42 +   new",
  ]);
});

test("eight rows stay, the changes and then the nearest context, until details are shown", () => {
  const call = edit([...CONTEXT, ...CHANGE, ...Array.from({ length: 5 }, (_, at) => `+3${at} more`)]);
  const hidden = rows(call);
  expect(hidden).toHaveLength(10);
  expect(hidden.filter((row) => / [+-] /.test(row))).toHaveLength(7);
  expect(hidden.at(-1)).toBe("… 6 more lines");
  expect(hasDetail(call, 60)).toBe(true);
  expect(rows(call, { isShown: true })).toHaveLength(15);
});

test("a source line is one row, cut to a narrow window with tabs opened", () => {
  const shown = rows(edit([`+ 1 \t${"long".repeat(30)}`]), { columns: 30 });
  expect(shown).toHaveLength(2);
  expect(shown[1]).toStartWith("│  1 +     long");
  expect(Bun.stringWidth(shown[1]!)).toBeLessThanOrEqual(30);
});

test("lines from a file cannot drive the terminal", () => {
  expect(rows(edit(["+ 1 a\x1b[2Jb"]))[1]).toBe("│  1 + ab");
});

test("inside a group the trunk is the only bar, and the last call gets one", () => {
  const group = renderToolGroup([edit(["+ 1 a"]), { ...edit(["+ 1 b"]), id: "2" }], 60, plain);
  expect(group.slice(1)).toEqual(["├ Edited cart.ts +1 -1", "│  1 + a", "└ Edited cart.ts +1 -1", "  │  1 + b"]);
});

test.each([
  [20, 20, 3, 5],
  [20, 2, 6, 2],
  [1, 20, 1, 7],
])("of %i removed and %i added lines, %i and %i are shown in file order", (removed, added, gone, come) => {
  const lines = (sign: string, count: number) => Array.from({ length: count }, (_, at) => `${sign}${at} x`);
  const shown = rows(edit([...lines("-", removed), ...lines("+", added)])).slice(1, -1);
  const numbered = (sign: string, count: number) => Array.from({ length: count }, (_, at) => `│ ${at} ${sign} x`);
  expect(shown).toEqual([...numbered("-", gone), ...numbered("+", come)]);
});

test("a call keeps 400 lines of a long diff and counts the rest", () => {
  const diff = Array.from({ length: 450 }, (_, at) => `+${at} x`).join("\n");
  const message = { role: "toolResult", toolName: "edit", isError: false, content: [], details: { diff } };
  const outcome = outcomeOf({ kind: "toolResult", model: [message] } as never);
  expect(outcome.state === "done" && outcome.changes).toMatchObject({ added: 450, dropped: 50 });
  expect(outcome.state === "done" && outcome.changes?.lines).toHaveLength(400);
});
