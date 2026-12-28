import { expect, setDefaultTimeout, test } from "bun:test";
import { until } from "~test/support/background.ts";
import { CTRL_O, count, project, start } from "~test/support/details-run.ts";
import { shown } from "~test/support/open-task.ts";
import { SHOW_CURSOR } from "~/console/rendering/escapes.ts";
import { emulateScreen } from "~test/support/screen.ts";

setDefaultTimeout(30_000);
const ASKS = "Ask anything";
const ESCAPE = "\x1b";
const MAIN_SCREEN = "\x1b[?1049l";
const RESTING = "↑↓ scroll · esc back";

type Run = ReturnType<typeof start>;

const chat = (script: string, prompt = "go") => start(script, ["-i", prompt]);
const isPage = (screen: string) => screen.startsWith("Details\n");
const steady = (screen: string) => screen.replaceAll(/\(\d+s\)/g, "").replaceAll("•", " ");

async function open(run: Run, part: string) {
  run.type(CTRL_O);
  return shown(run, new RegExp(`^Details\\n[\\s\\S]*${RegExp.escape(part)}`));
}

async function close(run: Run, key = CTRL_O) {
  run.type(key);
  await until(() => !isPage(run.display()) || undefined);
}

async function restored(run: Run, before: string) {
  await until(() => steady(run.display()) === steady(before) || undefined).catch(() => {});
  expect(steady(run.display())).toBe(steady(before));
}

async function leave(run: Run) {
  run.type("\x04");
  expect(await run.child.exited).toBe(0);
}

test.each([
  ["ctrl+o", CTRL_O],
  ["esc", ESCAPE],
])("at the prompt, %s gives back the same chat picture", async (_name, key) => {
  const run = chat("command");
  await run.shows(ASKS);
  const before = run.display();
  const page = await open(run, "│ one\n│ two");
  expect(page).toContain("› go");
  expect(page).toContain(RESTING);
  await close(run, key);
  await restored(run, before);
  await leave(run);
});

test("during a run the chat picture is the same after the page, and esc stops nothing", async () => {
  const run = start("step");
  await run.shows("Running");
  const before = await shown(run, "esc stops it");
  expect(await open(run, "Running")).toContain("live · ↑↓ scroll · esc back");
  await close(run, ESCAPE);
  await restored(run, before);
  await Bun.write(`${project.folder}/go`, "");
  expect(await run.child.exited).toBe(0);
  expect(run.display()).toContain("✓");
  expect(run.display()).not.toContain("Stopped");
});

test("the page follows a command while it runs", async () => {
  const run = start("running");
  await run.shows("Running echo early");
  await open(run, "│ early");
  await shown(run, "│ late");
  await shown(run, "Done with it.");
  await close(run);
  expect(await run.child.exited).toBe(0);
  expect(run.display()).not.toContain("│");
});

test("a single run that ends under the page stays on it, and leaves the finished chat", async () => {
  const run = start("running");
  await run.shows("Running echo early");
  await open(run, "› go");
  await shown(run, /the answer is ready\n↑↓ scroll · esc back$/);
  expect(run.child.exitCode).toBeNull();
  run.type(CTRL_O);
  expect(await run.child.exited).toBe(0);
  expect(run.display()).toContain("● Ran echo early; sleep 3; echo late ✓\n\nDone with it.");
  expect(isPage(run.display())).toBe(false);
});

test("two turns are both on the page", async () => {
  const run = chat("chat", "first");
  await run.shows(ASKS);
  run.type("second\r");
  await run.shows(ASKS, 2);
  const page = await open(run, "has seen 2: second");
  expect(page).toContain("› first");
  expect(page).toContain("has seen 1: first");
  expect(page).toContain("› second");
  await close(run);
  await leave(run);
});

test("your ! command has its output on the page", async () => {
  const run = chat("chat", "first");
  await run.shows(ASKS);
  run.type("!echo mine-$((40+2))\r");
  await run.shows(ASKS, 2);
  await open(run, "│ mine-42");
  await close(run);
  await leave(run);
});

test("text and ctrl+o read at once leave the text in the steering draft", async () => {
  const run = start("step");
  await run.shows("Running");
  run.type("/");
  await run.shows("esc close");
  run.type(`abc${CTRL_O}`);
  await shown(run, /^Details\n/);
  await close(run);
  expect(run.display()).toContain("abc");
  run.type(ESCAPE);
  await Bun.write(`${project.folder}/go`, "");
  expect(await run.child.exited).toBe(0);
});

test("a draft at the prompt stays", async () => {
  const run = chat("chat", "first");
  await run.shows(ASKS);
  run.type("half");
  await run.shows("half");
  await open(run, "› first");
  await close(run);
  run.type(" way\r");
  await run.shows("has seen 2: half way");
  await run.shows(ASKS, 2);
  await leave(run);
});

test("a steering draft stays", async () => {
  const run = start("step");
  await run.shows("Running");
  run.type("/keep this");
  await run.shows("keep this");
  await open(run, "Running");
  await close(run);
  expect(run.display()).toContain("keep this");
  run.type(ESCAPE);
  await Bun.write(`${project.folder}/go`, "");
  expect(await run.child.exited).toBe(0);
});

test("after a resize under the page the main screen is whole", async () => {
  const run = chat("command");
  await run.shows(ASKS);
  await open(run, "│ two");
  const at = run.raw().length;
  run.child.terminal!.resize(50, 40);
  await until(() => run.raw().slice(at).includes("\x1b[2J") || undefined);
  run.type(CTRL_O);
  await until(() => run.raw().slice(at).includes(MAIN_SCREEN) || undefined);
  await leave(run);
  const emulator = emulateScreen({ columns: 120, rows: 40 });
  emulator.write(run.raw().slice(0, at).replaceAll("\r\n", "\n"));
  emulator.resize(50, { reflows: true });
  emulator.write(run.raw().slice(at).replaceAll("\r\n", "\n"));
  expect(count(emulator.text(), "Done with it.")).toBe(1);
  expect(emulator.text()).not.toContain("│ two");
});

test("a killed run gives back the main screen and the cursor", async () => {
  const run = start("running");
  await run.shows("Running echo early");
  await open(run, "│ early");
  run.child.kill("SIGTERM");
  await run.child.exited;
  expect(isPage(run.display())).toBe(false);
  const restored = run.raw().slice(run.raw().lastIndexOf(MAIN_SCREEN));
  expect(restored).toStartWith(MAIN_SCREEN);
  expect(restored).toContain(SHOW_CURSOR);
});

test.each([
  ["ctrl+b", "\x02"],
  ["ctrl+c", "\x03"],
])("%s on the page only closes it, and the run goes on", async (_name, key) => {
  const run = start("running");
  await run.shows("Running echo early");
  await open(run, "│ early");
  await close(run, key);
  expect(await run.child.exited).toBe(0);
  expect(run.display()).toContain("Done with it.");
  expect(run.display()).not.toContain("Stopped");
});

test("in a window of 30 columns the page fits, and the chat comes back as it was", async () => {
  const run = start("command", ["-i", "go"], { columns: 30, rows: 30 });
  await run.shows(ASKS);
  const before = run.display();
  const page = await open(run, "│ two");
  expect(page.split("\n").filter((line) => Bun.stringWidth(line) > 30)).toEqual([]);
  expect(page).toContain("esc back");
  await close(run);
  await restored(run, before);
  await leave(run);
});
