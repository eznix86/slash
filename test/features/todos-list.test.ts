import { afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import { join } from "node:path";
import { folderName } from "~/sessions/folder.ts";
import { createProject } from "~test/support/project.ts";
import { startInTerminal } from "~test/support/terminal.ts";
import { HELP, todosOf } from "~test/support/todo-list-run.ts";

setDefaultTimeout(20_000);
let project: Awaited<ReturnType<typeof createProject>>;
beforeEach(async () => {
  project = await createProject();
});
afterEach(() => project.remove());
const { list, saved, add, open, until } = todosOf(() => project);

test("an empty list offers to add the first item, and keeps it", async () => {
  const run = await open(["t"]);
  expect(run.display()).toContain("Todos · empty\n\n  No todos yet. Press a to add the first one.");
  await run.press("a", "New todo");
  run.type("write the test\r");
  await until(["open write the test"]);
  await run.shows("Todos · 0 of 1 done");
  expect(run.display()).toContain("› · write the test");
  await run.close();
});

test("space and enter check off and reopen, and the arrows move", async () => {
  await add("one", "two");
  const run = await open();
  await run.press(" ", "1 of 2 done");
  await run.press("\x1b[B", "› ");
  await run.press("\r", "2 of 2 done");
  await until(["done one", "done two"]);
  await run.press(" ", "1 of 2 done");
  expect(run.display()).toContain("  ✓ one\n› · two");
  await run.close();
});

test("esc in the input line goes back to the list and adds nothing", async () => {
  await add("one");
  const run = await open();
  await run.press("a", "New todo");
  run.type("never");
  await run.press("\x1b", HELP);
  await run.close();
  expect(await saved()).toEqual(["open one"]);
});

test("changes of another process appear in the open list", async () => {
  await add("one");
  const run = await open();
  await list().change([{ kind: "add", text: "from the agent" }], { by: "agent" });
  await run.shows("from the agent");
  await run.close();
});

test("text is cleaned and cut, and the selected item is shown whole", async () => {
  await add(`\x1b]0;owned\x07\x1b[31mred\x1b[0m ${"long ".repeat(40)}end`);
  const run = await open();
  expect(run.raw()).not.toContain("owned");
  expect(run.raw()).not.toContain("\x1b[31m");
  expect(run.display()).toContain("› · red long");
  expect(run.display()).toContain("…\n    ");
  expect(run.display()).toContain("long end");
  await run.close();
});

test("a damaged list is named and the command fails", async () => {
  const path = join(project.home, folderName(project.folder), "todos.json");
  await add("one");
  await Bun.write(path, "[]");
  const run = startInTerminal(project, ["todos"]);
  expect(await run.child.exited).toBe(1);
  expect(run.screen()).toContain("todos.json is damaged.");
  expect(await Bun.file(path).text()).toBe("[]");
});

test("/todos, / todos and /t open the list in the chat, and the chat goes on", async () => {
  await add("one");
  const run = startInTerminal(project, ["-i"], { FAUX_SCRIPT: "chat" });
  await run.shows("Ask anything");
  let asked = 1;
  for (const [index, message] of ["/todos", "/ todos", "/t"].entries()) {
    run.type(`${message}\r`);
    await run.shows(HELP, index + 1);
    run.type("\x1b");
    await run.shows("Ask anything", ++asked);
  }
  run.type("hello\r");
  await run.shows("small has seen 2: hello");
  run.type("\x1b");
  expect(await run.child.exited).toBe(0);
});
