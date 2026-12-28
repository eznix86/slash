import { expect, test } from "bun:test";
import { renderToolGroup, type ToolCall } from "~/console/components/tool-group.ts";
import { createPalette } from "~/console/rendering/palette.ts";
import { createSurface } from "~test/support/surface.ts";

const call = (name: string, args: Record<string, unknown>, rest: Partial<ToolCall> = {}): ToolCall => ({
  id: `${name} ${JSON.stringify(args)}`,
  name,
  args,
  state: "done",
  ...rest,
});

function show(calls: ToolCall[], { columns = 60, rows = 12 } = {}) {
  const surface = createSurface({ columns, rows });
  const record = (next: ToolCall) => {
    surface.tools.record(next);
    surface.screen.open(surface.tools.block);
    surface.screen.paint();
  };
  calls.forEach(record);
  return { ...surface, record };
}

const bash = (command: string, rest?: Partial<ToolCall>) => call("bash", { command }, rest);
const read = (path: string, rest?: Partial<ToolCall>) => call("read", { path }, rest);

test.each([
  [read("package.json"), "● Read package.json"],
  [bash("ls -la"), "● Ran ls -la ✓"],
  [bash("ls -la", { state: "running" }), "● Running ls -la"],
  [bash("bun test", { state: "failed", exitCode: 1 }), "● Exited 1 bun test"],
  [
    call("edit", { path: "notes.txt" }, { state: "failed", reason: "Could not find the exact text in notes.txt." }),
    "● Couldn't edit notes.txt · text not found",
  ],
  [
    call("edit", { path: "notes.txt" }, { changes: { added: 2, removed: 1, lines: [], dropped: 0 } }),
    "● Edited notes.txt +2 -1",
  ],
  [call("write", { path: "a.ts" }, { state: "running" }), "● Writing a.ts"],
  [call("search", {}), "● Ran search"],
  [call("available_models", { search: "haiku" }), "● Looked up models · haiku"],
  [call("available_models", {}), "● Looked up models"],
])("one call is one line", (only, line) => {
  expect(show([only]).emulator.text()).toBe(line);
});

test("several calls form one group with a summary", () => {
  expect(show([bash("ls -la"), read("package.json")]).emulator.text()).toBe(
    "● Ran a command, read a file ✓\n├ Ran ls -la\n└ Read package.json",
  );
  expect(show([bash("a"), bash("b"), call("edit", { path: "c" })]).emulator.text()).toStartWith(
    "● Ran commands, edited a file ✓\n",
  );
  expect(show([read("a"), read("b")]).emulator.text()).toStartWith("● Read files\n");
});

test("a group with a failure counts it and has no check mark", () => {
  const failed = bash("bun test", { state: "failed", exitCode: 1 });
  expect(show([bash("ls"), failed]).emulator.text()).toBe("● Ran commands ✗ · 1 failed\n├ Ran ls\n└ Exited 1 bun test");
});

test("a running call changes in place to its past form", () => {
  const { emulator, record } = show([bash("ls", { state: "running" }), read("a", { state: "running" })]);
  expect(emulator.text()).toBe("● Running a command, reading a file\n├ Running ls\n└ Reading a");
  record(read("a"));
  record(bash("ls"));
  expect(emulator.text()).toBe("● Ran a command, read a file ✓\n├ Ran ls\n└ Read a");
});

test("a long command is one line, cut to the width", () => {
  const { emulator } = show([bash(`echo ${"long ".repeat(30)}\nsecond line`)], { columns: 30 });
  expect(emulator.text()).toStartWith("● Ran echo long long");
  expect(emulator.text()).toEndWith("… ✓");
  expect(emulator.text()).not.toContain("\n");
});

test("in a group longer than the window, the rows that no longer fit stay as printed", () => {
  const calls = Array.from({ length: 20 }, (_, index) => read(`file-${index}`, { state: "running" }));
  const { emulator, record, screen } = show(calls, { rows: 8 });
  for (const running of calls) record({ ...running, state: "done" });
  screen.commit();
  const lines = emulator.text().split("\n");
  expect(lines).toHaveLength(21);
  expect(lines[1]).toBe("├ Reading file-0");
  expect(lines.slice(-2)).toEqual(["├ Read file-18", "└ Read file-19"]);
});

test("between intro, group, text, activity line and measurements is one empty line, never two", async () => {
  const { emulator, screen, record, message, activity, texts } = show([]);
  screen.print("intro", "/ in here");
  record(bash("ls"));
  activity.show({ word: "Thinking" });
  await Bun.sleep(200);
  expect(emulator.text()).toStartWith("/ in here\n\n● Ran ls ✓\n\n• Thinking (");

  activity.hide();
  message.append("The answer.");
  message.complete();
  screen.open(message.block);
  screen.commit();
  screen.print("note", "a note");
  screen.print("note", "another");
  record(read("b"));
  screen.commit();
  screen.print("measurements", "1ms");

  expect(emulator.text()).toBe("/ in here\n\n● Ran ls ✓\n\nThe answer.\n\na note\nanother\n\n● Read b\n\n1ms");
  for (const text of texts) expect(text).not.toContain("\n\n\n");
});

test("a warning while a call runs goes above the group, which still changes in place", () => {
  const { emulator, screen, record } = show([bash("sleep 1", { state: "running" })]);
  screen.print("note", "⚠ slow");
  record(bash("sleep 1"));
  expect(emulator.text()).toBe("⚠ slow\n\n● Ran sleep 1 ✓");
});

test("a stopped call says so and is not counted as failed", () => {
  const stopped = bash("sleep 20", { state: "stopped" });
  expect(show([stopped]).emulator.text()).toBe("● Stopped sleep 20");
  expect(show([read("a.txt", { state: "stopped" })]).emulator.text()).toBe("● Stopped a.txt");
  expect(show([bash("ls"), stopped]).emulator.text()).toBe("● Ran commands\n├ Ran ls\n└ Stopped sleep 20");
  const failed = bash("false", { state: "failed", exitCode: 1 });
  expect(show([failed, stopped]).emulator.text()).toStartWith("● Ran commands ✗ · 1 failed\n");
});

test.each([
  [call("web_search", { query: "bun release notes" }), "● Searched the web for bun release notes"],
  [call("web_search", { query: "bun" }, { state: "running" }), "● Searching the web for bun"],
  [call("web_read", { url: "https://bun.sh/blog/" }), "● Read bun.sh/blog"],
  [
    call("web_read", { url: "http://www.a.example/x" }, { state: "failed", reason: "The server answered 404" }),
    "● Couldn't read a.example/x · The server answered 404",
  ],
])("a call to the web is one line", (only, line) => {
  expect(show([only]).emulator.text()).toBe(line);
});

test("a long address is cut, and searches and pages are counted", () => {
  const page = call("web_read", { url: `https://bun.sh/blog/${"a".repeat(80)}` });
  const search = call("web_search", { query: "bun" });

  expect(show([page]).emulator.text()).toStartWith("● Read bun.sh/blog/a");
  expect(show([page]).emulator.text()).toEndWith("…");
  expect(show([search, page]).emulator.text()).toStartWith("● Ran a web search, read a page\n");
});

const searched = (state: "running" | "done", rest: Partial<ToolCall> = {}) =>
  call("web_search", { query: "Bun 1.5 release notes" }, { state, subject: "Keenable", ...rest });

test.each([
  [searched("running", { subject: "Exa" }), "● Searching the web · Bun 1.5 release notes · Exa"],
  [searched("done"), "● Searched the web · Bun 1.5 release notes · Keenable"],
  [searched("done", { subject: undefined }), "● Searched the web for Bun 1.5 release notes"],
])("a search names its service, and an older session shows its line as before", (only, line) => {
  expect(show([only]).emulator.text()).toBe(line);
});

test.each([
  [searched("running", { subject: "Firecrawl" }), "Firecrawl"],
  [searched("done"), "Keenable"],
])("at 30 columns the search words are cut and the service stays", (only, service) => {
  const shown = show([only], { columns: 30 }).emulator.text();

  expect(shown).toEndWith(`… · ${service}`);
  expect(shown.split("\n")).toHaveLength(1);
});

test("the details of a search name the services that were left first", () => {
  const only = searched("done", { tried: ["Exa: limit reached"] });
  const lines = renderToolGroup([only], 60, createPalette({ NO_COLOR: "1" }), { isShown: true }).map(Bun.stripANSI);

  expect(lines.join("\n")).toContain("Exa: limit reached");
  expect(renderToolGroup([only], 60, createPalette({ NO_COLOR: "1" })).join("")).not.toContain("limit reached");
});
