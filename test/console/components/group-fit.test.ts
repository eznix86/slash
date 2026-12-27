import { expect, test } from "bun:test";
import { createToolGroup, type ToolCall } from "~/console/components/tool-group.ts";
import { createPalette } from "~/console/rendering/palette.ts";

const HEIGHT = 24;

const edit = (id: string, count = 8): ToolCall => ({
  id,
  name: "edit",
  args: { path: `${id}.ts` },
  state: "done",
  changes: { added: count, removed: 0, lines: Array.from({ length: count }, (_, at) => `+${at} ${id}`), dropped: 0 },
});

const output = { text: Array.from({ length: 40 }, (_, at) => `out${at}`).join("\n"), droppedLines: 0 };

const bash = (state: "running" | "done", id = "sh"): ToolCall => ({
  id,
  name: "bash",
  args: { command: "bun test" },
  output,
  state,
});

function group(calls: ToolCall[], { shown = false, onFreeze = (_: ToolCall[]) => {} } = {}) {
  const palette = createPalette({ NO_COLOR: "1" });
  const tools = createToolGroup(palette, { details: { shown }, height: () => HEIGHT, onFreeze });
  calls.forEach(tools.record);
  const rows = () => tools.block.rows(60).map((row) => row.text);
  return { tools, rows };
}

const linesOf = (rows: string[], id: string) => rows.filter((row) => row.includes(`+ ${id}`)).length;

test("edits keep their rows while a command starts and everything fits", () => {
  const { rows } = group([edit("a"), edit("b"), bash("running")]);
  expect([linesOf(rows(), "a"), linesOf(rows(), "b")]).toEqual([8, 8]);
});

test("a group that can still change fits the window, and the oldest edits shrink first", () => {
  const { rows, tools } = group([bash("running"), edit("a"), edit("b"), edit("c")]);
  expect(rows().length).toBeLessThanOrEqual(HEIGHT - 4);
  for (const id of ["a", "b", "c"]) expect(rows().join("\n")).toContain(`Edited ${id}.ts`);
  expect([linesOf(rows(), "a"), linesOf(rows(), "c")]).toEqual([0, 8]);
  tools.record(bash("done"));
  expect([linesOf(rows(), "a"), linesOf(rows(), "b"), linesOf(rows(), "c")]).toEqual([8, 8, 8]);
});

test("a very long edit shown in full does not push a running group past the window", () => {
  const { rows } = group([edit("a", 400), bash("running")], { shown: true });
  expect(rows().length).toBeLessThanOrEqual(HEIGHT - 4);
  expect(rows()).toContain("  │ out39");
});

test("more calls than the window has rows are counted, not drawn past it", () => {
  const { rows } = group([...Array.from({ length: 30 }, (_, at) => edit(`e${at}`)), bash("running")]);
  expect(rows().length).toBeLessThanOrEqual(HEIGHT - 4);
  expect(rows().join("\n")).toMatch(/… \d+ earlier calls/);
});

test.each([
  ["an edit", [edit("a"), edit("b")]],
  ["the output of a command", [bash("done"), edit("b")]],
])("a cut inside %s keeps the rows below it, and the call", (_name, calls) => {
  const frozen: ToolCall[][] = [];
  const { rows, tools } = group(calls, { shown: true, onFreeze: (list) => void frozen.push(list) });
  const before = rows();
  const above = tools.block.rows(60).slice(0, 5);
  const kept = tools.block.release!(above, 60);
  expect(kept).toEqual([]);
  expect(rows()).toEqual(before.slice(5));
  tools.block.freeze();
  expect(frozen.map((list) => list.map((call) => call.id))).toEqual([calls.map((call) => call.id)]);
});
