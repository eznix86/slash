import { expect, test } from "bun:test";
import type { AgentProgress } from "~/console/components/agent-progress.ts";
import type { ToolCall } from "~/console/components/tool-group.ts";
import { createSurface } from "~test/support/surface.ts";

const agent = (title: string, rest: Partial<ToolCall> = {}): ToolCall => ({
  id: title,
  name: "agent",
  args: { kind: "explore", title, task: title },
  state: "running",
  ...rest,
});

const ran = (seconds: number, steps: number): AgentProgress => ({ kind: "ended", steps, seconds });

function running(activity: [tool: string, target: string], seconds: number): AgentProgress {
  const [tool, target] = activity;
  const startedAt = Date.now() - seconds * 1000;
  return { kind: "running", steps: 3, startedAt, activity: { tool, target, isDone: false } };
}

function show(calls: ToolCall[], { columns = 80, rows = 20 } = {}) {
  const surface = createSurface({ columns, rows });
  for (const call of calls) {
    surface.tools.record(call);
    surface.screen.open(surface.tools.block);
  }
  surface.screen.paint();
  return surface;
}

const three = [
  agent("find all callers of openAgent", { state: "done", progress: ran(34, 12), output: undefined }),
  agent("read the test helpers", { progress: running(["read", "test/support/chat.ts"], 21) }),
  agent("fix the parser", { progress: running(["bash", "bun test"], 18) }),
];

test("calls side by side are one block that says how many are done", () => {
  expect(show(three).emulator.text()).toBe(
    [
      "● Agents · 1 of 3 done",
      "├ ✓ find all callers of openAgent · 12 steps · 34s",
      "├ › read the test helpers · Reading test/support/chat.ts · 21s",
      "└ › fix the parser · Running bun test · 18s",
    ].join("\n"),
  );
});

test("a waiting, a failed and a stopped one each say so", () => {
  const calls = [
    agent("one", { progress: { kind: "waiting" } }),
    agent("two", { state: "failed", reason: "model_error: the model is gone" }),
    agent("three", { state: "stopped", progress: ran(5, 1) }),
  ];

  expect(show(calls).emulator.text()).toBe(
    [
      "● Agents · 2 of 3 done · 1 failed",
      "├ · one · waiting",
      "├ ✗ two · model_error: the model is gone",
      "└ stopped · three",
    ].join("\n"),
  );
});

test("a narrow screen keeps the title and the time and cuts what it does", () => {
  const calls = [agent("read the test helpers", { progress: running(["read", "test/support/chat.ts"], 21) })];

  expect(show(calls, { columns: 46 }).emulator.text().split("\n")[1]).toBe(
    "└ › read the test helpers · Reading t… · 21s",
  );
});

test("progress updates the row in place", () => {
  const surface = show([agent("look")]);

  surface.tools.progress("look", running(["grep", "needle"], 2));
  surface.screen.paint();

  expect(surface.emulator.text()).toBe("● Agents · 0 of 1 done\n└ › look · Searching needle · 2s");
});

test("the report of each is shown with the details, and only then", () => {
  const output = { text: "Two callers.\nBoth in tests.", droppedLines: 0 };
  const calls = [agent("look", { state: "done", progress: ran(3, 2), output })];
  const surface = show(calls);
  expect(surface.emulator.text()).not.toContain("Two callers.");
  expect(surface.tools.hasHiddenDetail(80)).toBe(true);

  surface.details.shown = true;
  surface.screen.paint();

  expect(surface.emulator.text()).toContain("└ ✓ look · 2 steps · 3s\n  │ Two callers.\n  │ Both in tests.");
});

test("agents beside other calls keep their own block", () => {
  const read: ToolCall = { id: "read", name: "read", args: { path: "a.ts" }, state: "done" };

  expect(show([read, agent("look", { progress: { kind: "waiting" } })]).emulator.text()).toBe(
    "● Read a.ts\n● Agents · 0 of 1 done\n└ · look · waiting",
  );
});

test("a stopped group says how many were stopped and marks each", () => {
  const calls = [
    agent("Run sleep 57 (worker A)", { state: "stopped" }),
    agent("Run sleep 57 (worker B)", { state: "stopped" }),
  ];

  expect(show(calls).emulator.text()).toBe(
    ["● Agents · 2 stopped", "├ stopped · Run sleep 57 (worker A)", "└ stopped · Run sleep 57 (worker B)"].join("\n"),
  );
});
