import { afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import { join } from "node:path";
import { createProject } from "~test/support/project.ts";
import { startInTerminal } from "~test/support/terminal.ts";

setDefaultTimeout(20_000);

let project: Awaited<ReturnType<typeof createProject>>;
beforeEach(async () => {
  project = await createProject();
});
afterEach(() => project.remove());

const save = (stored: object) => Bun.write(join(project.home, "settings.json"), JSON.stringify(stored));
const ollamaDown = () =>
  Bun.write(
    join(project.home, "auth.json"),
    JSON.stringify({
      alpha: { type: "api_key", key: "stored-key" },
      ollama: { type: "api_key", env: { OLLAMA_ADDRESS: "http://127.0.0.1:1" } },
    }),
  );
const settings = () => startInTerminal(project, ["settings"], { FAUX_SCRIPT: "chat", FAUX_THINKING: "1" });
const warnings = (screen: string) => screen.split("Ollama does not answer").length - 1;

test.each([
  ["settings", "chat\toff"],
  ["sessions", "No sessions"],
  ["todos", "No todos yet"],
  ["memory", "Nothing remembered yet"],
  ["cron", "No schedules"],
  ["tasks", "No tasks"],
  ["models", "alpha/small"],
  ["providers", "alpha\t"],
])("%s with a piped stdout prints plain text and opens no screen", async (word, printed) => {
  const shell = ["sh", "-c", `"${process.execPath}" "${project.command[1]}" ${word} > listed`];
  const run = startInTerminal({ ...project, command: shell }, []);
  while (run.child.exitCode === null && !run.screen().includes("esc ")) await Bun.sleep(20);
  const opened = run.screen().includes("esc ");
  if (opened) run.type("\x1b");
  await run.child.exited;
  expect(opened).toBe(false);
  expect(await Bun.file(join(project.folder, "listed")).text()).toContain(printed);
});

test("a save that fails after esc is still shown, and the exit code says so", async () => {
  const run = settings();
  await run.shows("esc close");
  await Bun.write(join(project.home, "settings.json"), "{");
  run.type(" \x1b");
  expect(await run.child.exited).toBe(1);
  expect(run.screen()).toContain("✗");
  expect(run.screen()).toContain("settings.json");
});

test("an Ollama that is down is asked once per opening when the default model is one of its models", async () => {
  await ollamaDown();
  await save({ model: { provider: "ollama", modelId: "tiny:latest" } });
  const run = settings();
  await run.shows("esc close");
  run.type(" ");
  await run.shows("› Chat by default           on");
  run.type(" ");
  await run.shows("› Chat by default           off");
  run.type("\x1b");
  expect(await run.child.exited).toBe(0);
  expect(warnings(run.screen())).toBe(1);
});

test("an Ollama that is down is not asked when the default model is of another provider", async () => {
  await ollamaDown();
  const run = settings();
  await run.shows("esc close");
  run.type(" ");
  await run.shows("› Chat by default           on");
  run.type("\x1b");
  expect(await run.child.exited).toBe(0);
  expect(warnings(run.screen())).toBe(0);
});

test.each([
  ["model", 1, "Choose the default model"],
  ["thinking", 2, "Thinking for small"],
])("space opens the list of the %s row, as the help says", async (_name, down, title) => {
  const run = settings();
  await run.shows("esc close");
  run.type("\x1b[B".repeat(down) + " ");
  await run.shows(title);
  run.type("\x1b");
  await run.shows("esc close", 2);
  run.type("\x1b");
  expect(await run.child.exited).toBe(0);
});
