import { expect, test } from "bun:test";
import type { ToolCall } from "~/console/components/tool-group.ts";
import type { Block } from "~/console/rendering/screen.ts";
import { toRows } from "~/console/rendering/rows.ts";
import { createSurface } from "~test/support/surface.ts";

const read = (path: string, state: ToolCall["state"]): ToolCall => ({ id: path, name: "read", args: { path }, state });

function setUp(rows = 12) {
  const surface = createSurface({ columns: 40, rows });
  const { emulator, window, screen, tools } = surface;
  const record = (path: string, state: ToolCall["state"]) => {
    tools.record(read(path, state));
    screen.open(tools.block);
    screen.paint();
  };
  const resize = (columns: number, options?: { reflows: boolean }) => {
    window.columns = columns;
    emulator.resize(columns, options);
  };
  return { ...surface, record, resize };
}

const live = (text: string): Block => ({
  kind: "tools",
  rows: (columns) => toRows(text, columns),
  canMoveDown: () => true,
  freeze() {},
});

test("dragging the window leaves one copy of a running group, which stays one group", () => {
  const { emulator, screen, record, resize } = setUp();
  screen.print("note", "kept");
  record("a", "running");
  record("b", "running");
  for (const columns of [36, 30, 24, 30, 40]) {
    resize(columns);
    screen.paint();
  }
  record("a", "done");
  record("b", "done");
  expect(emulator.text()).toBe("kept\n\n● Read files\n├ Read a\n└ Read b");
});

test("in a terminal that reflows, widening erases the merged rows and nothing above them", () => {
  const { emulator, screen, resize } = setUp();
  screen.print("note", "kept");
  screen.open(live("x".repeat(100)));
  screen.paint();
  resize(80, { reflows: true });
  screen.paint();
  expect(emulator.text()).toBe(`kept\n\n${"x".repeat(80)}\n${"x".repeat(20)}`);
});

test("a line printed right after a resize lands above the live rows, with no stale copy", () => {
  const { emulator, screen, resize } = setUp();
  screen.print("note", "kept");
  screen.open(live("x".repeat(100)));
  screen.paint();
  resize(80, { reflows: true });
  screen.print("note", "warned");
  expect(emulator.text()).toBe(`kept\nwarned\n\n${"x".repeat(80)}\n${"x".repeat(20)}`);
});

test.each([true, false])("a resize never erases what was printed before the live rows (reflows: %p)", (reflows) => {
  const { emulator, screen, resize } = setUp();
  screen.print("note", "first\nsecond\nthird");
  screen.open(live(`${"x".repeat(90)}\nshort`));
  screen.paint();
  for (const columns of [20, 70, 15, 40]) {
    resize(columns, { reflows });
    screen.paint();
    expect(emulator.text()).toStartWith("first\nsecond\nthird\n");
  }
});

test("a group taller than the window stays one group over a resize, with no row twice", () => {
  const { emulator, screen, record, resize } = setUp(8);
  const paths = Array.from({ length: 20 }, (_, index) => `file-${index}`);
  for (const path of paths) record(path, "running");
  resize(30);
  screen.paint();
  resize(50);
  screen.paint();
  for (const path of paths) record(path, "done");
  screen.commit();
  const lines = emulator.text().split("\n");
  expect(lines).toHaveLength(21);
  expect(lines.slice(-2)).toEqual(["├ Read file-18", "└ Read file-19"]);
});

test.each([30, 70])("a message taller than the window loses no word when the width becomes %i", (columns) => {
  const { emulator, screen, message, resize } = setUp(6);
  const words = Array.from({ length: 80 }, (_, index) => `w${index}`);
  message.append(words.join(" "));
  message.catchUp();
  screen.open(message.block);
  screen.paint();
  resize(columns);
  screen.paint();
  message.complete();
  screen.commit();
  const shown = new Set(emulator.text().split(/\s+/));
  expect(words.filter((word) => !shown.has(word))).toEqual([]);
});

test.each([30, 70])("erasing right after the width becomes %i takes the live rows and nothing above", (columns) => {
  const { emulator, screen, resize } = setUp();
  screen.print("note", "kept");
  screen.open(live("x".repeat(100)));
  screen.paint();
  resize(columns, { reflows: true });
  screen.suspend();
  expect(emulator.text()).toBe("kept");
});

test("a change of the details right after a resize leaves no stale rows", () => {
  const { emulator, screen, resize } = setUp();
  screen.print("note", "kept");
  screen.open({ ...live("x".repeat(100)), release: () => [] });
  screen.paint();
  resize(80, { reflows: true });
  screen.reshape(() => {});
  expect(emulator.text()).toBe(`kept\n\n${"x".repeat(80)}\n${"x".repeat(20)}`);
});

test.each([30, 70])("a suspended tall message loses no word and repeats at most one row at width %i", (columns) => {
  const { emulator, screen, message, resize } = setUp(6);
  const words = Array.from({ length: 80 }, (_, index) => `w${index}`);
  message.append(words.join(" "));
  message.catchUp();
  screen.open(message.block);
  screen.paint();
  screen.suspend();
  resize(columns);
  screen.paint();
  message.complete();
  screen.commit();
  const shown = emulator.text().split(/\s+/);
  expect(words.filter((word) => !shown.includes(word))).toEqual([]);
  expect(shown.filter((word) => word.startsWith("w")).length - words.length).toBeLessThanOrEqual(columns / 4);
});
