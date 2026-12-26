import { afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import { join } from "node:path";
import { count, finished, openLine } from "~test/support/steering-run.ts";
import { createProject } from "~test/support/project.ts";
import { startInTerminal } from "~test/support/terminal.ts";

const CTRL_T = "\x14";
setDefaultTimeout(8_000);

let project: Awaited<ReturnType<typeof createProject>>;
beforeEach(async () => {
  project = await createProject();
});
afterEach(() => project.remove());

const start = (script: string, args: string[]) =>
  startInTerminal(project, args, { FAUX_SCRIPT: script, FAUX_THINKING: "1" });
const release = () => Bun.write(join(project.folder, "go"), "");
const settings = () => project.read("settings.json");
async function saved(level: string) {
  const file = Bun.file(join(project.home, "settings.json"));
  while (!(await file.text()).includes(`"alpha/small": "${level}"`)) await Bun.sleep(20);
}
const save = (stored: object) => Bun.write(join(project.home, "settings.json"), JSON.stringify(stored));

test("ctrl+t during a run changes the level of the next request, and saves it for the model", async () => {
  await save({ showDetails: false, thinking: { "other/model": "high" } });
  const run = start("efforts", ["go"]);
  await run.shows("Running");
  run.type(CTRL_T);
  run.type(CTRL_T);
  await run.shows("· thinking low");
  await saved("low");
  await release();
  const screen = await finished(run);
  expect(screen).toContain("reasoning low");
  expect(count(screen, "● Ran")).toBe(1);
  expect(await settings()).toEqual({
    showDetails: false,
    thinking: { "other/model": "high", "alpha/small": "low" },
  });
});

test("a saved level is sent, named in the first line and in the activity line", async () => {
  await save({ thinking: { "alpha/small": "high" } });
  const run = start("efforts", ["go"]);
  await run.shows("· thinking high");
  await release();
  const screen = await finished(run);
  expect(screen).toContain(" · alpha/small · high\n");
  expect(screen).toContain("reasoning high");
});

test.each([
  ["no level", {}],
  ["a level the model does not have", { thinking: { "alpha/small": "max" } }],
])("with %s saved, none is sent and none is named", async (_name, stored) => {
  await save(stored);
  const run = start("effort", ["go"]);
  const screen = await finished(run);
  expect(screen).toContain(" · alpha/small\n");
  expect(screen).toContain("reasoning unsent");
  expect(screen).not.toContain("thinking");
  expect(await settings()).toEqual(stored);
});

test("a model without levels says so and saves nothing", async () => {
  const run = start("efforts", ["--model", "alpha/shared", "go"]);
  await run.shows("Running");
  run.type(CTRL_T);
  await run.shows("This model has no thinking levels");
  await release();
  await finished(run);
  expect(await Bun.file(join(project.home, "settings.json")).exists()).toBe(false);
});

test("at the chat prompt, the level shows at once and holds for the message sent right after", async () => {
  const run = start("effort", ["-i"]);
  await run.shows("Ask anything");
  run.type(CTRL_T);
  await run.shows("thinking minimal");
  run.type("go\r");
  await run.shows("reasoning minimal");
  await run.shows("Ask anything", 2);
  run.type("\x1b[116;5u");
  await run.shows("thinking low");
  run.type("\x1b");
  await finished(run);
  expect((await settings()).thinking).toEqual({ "alpha/small": "low" });
});

test("a steering message is sent with the level pressed just before it", async () => {
  const run = start("efforts", ["go"]);
  await run.shows("Running");
  run.type(CTRL_T);
  await openLine(run, "more\r");
  await release();
  expect(await finished(run)).toContain("reasoning minimal");
});

test("/ models asks for the level after the model, and lists it for scripts", async () => {
  const run = start("report", ["models"]);
  await run.shows("Choose the default model");
  run.type("big\r");
  await run.shows("Thinking for big");
  await run.shows("current");
  run.type("high\r");
  await finished(run);
  expect((await settings()).thinking).toEqual({ "alpha/big": "high" });

  const env = { ...project.env("report"), FAUX_THINKING: "1" };
  const list = Bun.spawn([...project.command, "models"], { env, cwd: project.folder, stdout: "pipe" });
  const rows = (await new Response(list.stdout).text()).split("\n");
  expect(rows).toContain("alpha/big\tAlpha: big\tcurrent\thigh");
  expect(rows).toContain("alpha/small\tAlpha: small");
});

test("Esc in the level list keeps the chosen model and its level, and a model without levels has no list", async () => {
  await save({ thinking: { "alpha/big": "low" } });
  const run = start("report", ["models"]);
  await run.shows("Choose the default model");
  run.type("big\r");
  await run.shows("Thinking for big");
  run.type("\x1b");
  await finished(run);
  expect(await settings()).toEqual({ model: { provider: "alpha", modelId: "big" }, thinking: { "alpha/big": "low" } });

  const plain = start("report", ["models"]);
  await plain.shows("Choose the default model");
  plain.type("shared\r");
  expect(await finished(plain)).not.toContain("Thinking for");
});

test("/models in a chat asks for the level, and the chat goes on with it", async () => {
  const run = start("effort", ["-i"]);
  await run.shows("Ask anything");
  run.type("/m\r");
  await run.shows("Choose the default model");
  run.type("big\r");
  await run.shows("Thinking for big");
  run.type("medium\r");
  await run.shows("Ask anything", 2);
  run.type("go\r");
  await run.shows("reasoning medium");
  await run.shows("Ask anything", 3);
  run.type("\x1b");
  await finished(run);
});
