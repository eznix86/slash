import { afterEach, expect, setDefaultTimeout, test } from "bun:test";
import { join } from "node:path";
import { fakeOllama } from "~test/support/fake-ollama.ts";
import { createProject } from "~test/support/project.ts";
import { startInTerminal } from "~test/support/terminal.ts";

setDefaultTimeout(30_000);

const QUESTION = "Who checks commands before they run?";
const DOWN = "\x1b[B";
const JUDGE = { provider: "alpha", modelId: "judge" };
const BIG = { provider: "alpha", modelId: "big" };
const SHARED = { provider: "beta", modelId: "shared" };

let project: Awaited<ReturnType<typeof createProject>>;
let server: ReturnType<typeof fakeOllama> | undefined;
afterEach(async () => {
  await server?.stop();
  server = undefined;
  await project.remove();
});

const PACKAGES = "Who reads new packages?";
const stored = () => project.read("settings.json");

async function home(connected: string[], settings?: object) {
  project = await createProject({ connected, judge: null });
  if (settings) await Bun.write(join(project.home, "settings.json"), JSON.stringify(settings));
}

type Run = ReturnType<typeof startInTerminal>;

async function answers(run: Run, step: string, keys = "\r") {
  await run.shows(step);
  run.type(keys);
}

async function connectsAlpha(run: Run, total = 7) {
  await answers(run, `1 of ${total}  Connect a provider`, "alpha\r");
  await answers(run, "Enter Alpha API key", "k\r");
  await answers(run, `2 of ${total}  Your main model`);
}

test("the whole guide with enter saves every answer and ends with what to try next", async () => {
  await home([]);
  const run = startInTerminal(project, []);
  await connectsAlpha(run);
  await answers(run, "3 of 7  Model for explore");
  await answers(run, "4 of 7  Model for worker");
  await answers(run, "5 of 7  Model for summaries");
  await answers(run, `6 of 7  ${QUESTION}`);
  await answers(run, `7 of 7  ${PACKAGES}`);

  expect(await run.child.exited).toBe(0);
  expect(run.screen()).not.toMatch(/is connected|Default model|Explore model:|Judge model/);
  expect(run.display()).toEndWith(
    [
      "✓ slash is ready",
      "",
      "  Main model     small · Alpha",
      "  Explore        same as the main model",
      "  Worker         same as the main model",
      "  Summaries      same as the main model",
      "  Checks         Judge · Alpha",
      "  Packages       always ask me",
      "",
      "/ setup      runs this guide again",
      "/ settings   has the rest: chat, notifications, cost limit and more",
      "",
      "Try: / what does this folder do?",
    ].join("\n"),
  );
  expect(await stored()).toEqual({
    model: { provider: "alpha", modelId: "small" },
    exploreModel: null,
    workerModel: null,
    summaryModel: null,
    judgeModel: JUDGE,
    inspectModel: "ask",
    setup: "done",
  });
});

test("a guide that was stopped goes on at the first step without an answer", async () => {
  await home([]);
  const first = startInTerminal(project, []);
  await connectsAlpha(first);
  await answers(first, "3 of 7", "\x03");
  expect(await first.child.exited).toBe(130);

  const next = startInTerminal(project, []);
  await answers(next, "3 of 7", "\x1b");
  await answers(next, "4 of 7", "\x1b");
  await answers(next, "5 of 7", "\x1b");
  await answers(next, "6 of 7", "\x1b");
  await answers(next, "7 of 7", "\x1b");
  expect(await next.child.exited).toBe(0);
  expect(next.screen()).not.toContain("1 of 7");
  expect(next.screen()).not.toContain("2 of 7");
  expect((await stored()).setup).toBe("done");

  const after = startInTerminal(project, []);
  expect(await after.child.exited).toBe(0);
  expect(after.screen()).toContain("Usage: / [options] <prompt>");
});

test("a person who is already connected never sees the guide", async () => {
  await home(["alpha"]);
  const run = startInTerminal(project, []);
  expect(await run.child.exited).toBe(0);
  expect(run.screen()).toContain("Usage: / [options] <prompt>");
  expect(run.screen()).not.toContain("of 7");
});

test("a first prompt goes through the guide, is then answered, and the judge is not asked again", async () => {
  await home([]);
  const run = startInTerminal(project, ["hello"]);
  await connectsAlpha(run);
  for (const step of [3, 4, 5, 6, 7]) await answers(run, `${step} of 7`);
  expect(await run.child.exited).toBe(0);
  expect(run.screen()).toContain("small has seen 1: hello");
  expect(run.screen()).not.toContain("Try: ");
  expect(run.screen().split(QUESTION)[0]).not.toContain("small has seen");
  expect(run.screen().match(/  Checks  /g)).toHaveLength(1);
});

test("with ask first off there are five steps", async () => {
  await home([], { asksBeforeRisky: false });
  const run = startInTerminal(project, []);
  await connectsAlpha(run, 6);
  for (const step of [3, 4, 5, 6]) await answers(run, `${step} of 6`);
  expect(await run.child.exited).toBe(0);
  expect(run.screen()).not.toContain(QUESTION);
  expect((await stored()).setup).toBe("done");
});

const atStepThree = (provider: string, modelId: string) => ({ setup: "started", model: { provider, modelId } });

test("explore recommends a small model of the main provider, and worker the main model", async () => {
  await home(["anthropic"], atStepThree("anthropic", "claude-sonnet-4-6"));
  const run = startInTerminal(project, []);
  for (const step of [3, 4, 5, 6, 7]) await answers(run, `${step} of 7`);
  expect(await run.child.exited).toBe(0);
  expect(run.screen()).toMatch(/› Claude Haiku 5\.5 +Anthropic · small, costs less/);
  expect(await stored()).toMatchObject({
    exploreModel: { provider: "anthropic", modelId: "claude-haiku-5-5" },
    workerModel: null,
    summaryModel: null,
  });
});

test("with a local model only, explore starts at the main model", async () => {
  server = fakeOllama();
  await home([], atStepThree("ollama", "tiny:latest"));
  const login = { type: "api_key", env: { OLLAMA_ADDRESS: server.url.origin } };
  await Bun.write(join(project.home, "auth.json"), JSON.stringify({ ollama: login }));
  const run = startInTerminal(project, []);
  for (const step of [3, 4, 5, 6, 7]) await answers(run, `${step} of 7`);
  expect(await run.child.exited).toBe(0);
  expect(run.screen()).toContain("› Same as the main model");
  expect(run.screen()).not.toContain("small, costs less");
  expect(await stored()).toMatchObject({ exploreModel: null, judgeModel: "ask" });
});

test("esc in the full list returns to the short list, and ctrl+c there stops the guide", async () => {
  await home(["alpha"], atStepThree("alpha", "small"));
  const run = startInTerminal(project, []);
  await answers(run, "3 of 7", DOWN + "\r");
  await answers(run, "esc goes back", "\x1b");
  await run.shows("3 of 7", 3);
  run.type(DOWN + "\r");
  await answers(run, "esc goes back", "big\r");
  await answers(run, "4 of 7", DOWN + "\r");
  await run.shows("esc goes back", 2);
  run.type("\x03");
  expect(await run.child.exited).toBe(130);
  expect(await stored()).toEqual({ ...atStepThree("alpha", "small"), exploreModel: BIG });
});

const CHOSEN_SMALL = { model: { provider: "alpha", modelId: "small" }, judgeModel: "ask" };

const CHOSEN = { model: BIG, exploreModel: SHARED, workerModel: null, summaryModel: BIG, judgeModel: "ask" };

test.each([
  ["enter", "\r"],
  ["esc", "\x1b"],
])("/ setup with %s keeps every value", async (_name, key) => {
  await home(["alpha", "beta"], CHOSEN);
  const run = startInTerminal(project, ["setup"]);
  for (const step of [1, 2, 3, 4, 5, 6, 7]) await answers(run, `${step} of 7`, key);
  expect(await run.child.exited).toBe(0);
  expect(run.screen()).toContain("› Keep the connected providers");
  expect(await stored()).toEqual({ ...CHOSEN, setup: "done" });
});

test("/ setup keeps an old subagent model for explore and for worker", async () => {
  await home(["alpha", "beta"], { subagentModel: SHARED });
  const run = startInTerminal(project, ["setup"]);
  for (const step of [1, 2, 3, 4, 5, 6, 7]) await answers(run, `${step} of 7`);
  expect(await run.child.exited).toBe(0);
  expect(await stored()).toMatchObject({ exploreModel: SHARED, workerModel: SHARED, summaryModel: null });
});

test("/ setup without a terminal says so", async () => {
  await home(["alpha"]);
  const { stderr, exitCode } = await project.run("report", ["setup"]);
  expect(stderr).toBe("/: / setup needs a terminal. Change one setting with / settings <name> <value>.\n");
  expect(exitCode).toBe(1);
});

test("a provider that offers no chat model asks step 1 again", async () => {
  server = fakeOllama({});
  await home([], { setup: "started" });
  const login = { type: "api_key", env: { OLLAMA_ADDRESS: server.url.origin } };
  await Bun.write(join(project.home, "auth.json"), JSON.stringify({ ollama: login }));
  const run = startInTerminal(project, []);
  await answers(run, "1 of 7  Connect a provider", "alpha\r");
  await answers(run, "Enter Alpha API key", "k\r");
  await answers(run, "2 of 7", "\x03");
  expect(await run.child.exited).toBe(130);
});

test("a sign-in that leaves no model says so and asks step 1 again", async () => {
  server = fakeOllama({});
  await home([]);
  const run = startInTerminal(project, []);
  await answers(run, "1 of 7", "ollama\r");
  await answers(run, "Ollama server", `${server.url.origin}\r`);
  await run.shows("Ollama offers no model to chat with. Choose a provider.");
  await run.shows("1 of 7", 2);
  run.type("\x03");
  expect(await run.child.exited).toBe(130);
});

test("a sign-in that fails gives its reason and asks step 1 again", async () => {
  await home([]);
  const run = startInTerminal(project, [], { LOGIN_REFUSED: "1" });
  await answers(run, "1 of 7", "alpha\r");
  await answers(run, "Enter Alpha API key", "k\r");
  await run.shows("Alpha is not connected: the key was refused");
  await run.shows("1 of 7", 2);
  run.type("\x03");
  expect(await run.child.exited).toBe(130);
});

test("a saved model or judge of a provider that is not connected is asked again", async () => {
  const gone = { provider: "beta", modelId: "shared" };
  await home(["alpha"], {
    setup: "started",
    model: { provider: "alpha", modelId: "small" },
    exploreModel: gone,
    workerModel: null,
    summaryModel: BIG,
    judgeModel: gone,
  });
  const run = startInTerminal(project, []);
  await answers(run, "3 of 7");
  await answers(run, "6 of 7");
  await answers(run, "7 of 7");
  expect(await run.child.exited).toBe(0);
  expect(run.screen()).not.toContain("4 of 7");
  expect(run.screen()).not.toContain("5 of 7");
  expect(await stored()).toMatchObject({ exploreModel: null, judgeModel: JUDGE, setup: "done" });
});

test.each([
  ["a prompt", ["hello"]],
  ["a chat", ["-i", "hello"]],
])("a stopped guide goes on before %s, which is then answered", async (_name, args) => {
  await home(["alpha"], atStepThree("alpha", "small"));
  const run = startInTerminal(project, args);
  for (const step of [3, 4, 5, 6, 7]) await answers(run, `${step} of 7`);
  await run.shows("small has seen 1: hello");
  if (args.includes("-i")) {
    await run.shows("Ask anything");
    run.type("\x04");
  }
  expect(await run.child.exited).toBe(0);
  expect((await stored()).setup).toBe("done");
});

const table = (...keys: string[]) => ({
  MAIN_TABLE: JSON.stringify(
    keys.map((key) => {
      const [provider, modelId] = key.split("/");
      return { provider, modelId };
    }),
  ),
});

const SHORT = table("alpha/big", "alpha/shared", "beta/shared");

async function atStepTwo(env: Record<string, string>, connected = ["alpha"]) {
  await home(connected, { setup: "started" });
  return startInTerminal(project, [], env);
}

async function finishes(run: Run) {
  for (const step of [3, 4, 5, 6, 7]) await answers(run, `${step} of 7`);
  expect(await run.child.exited).toBe(0);
}

test("the main model is a short list, and enter takes the recommended one", async () => {
  const run = await atStepTwo(SHORT);
  await answers(run, "2 of 7");
  await finishes(run);
  expect(run.screen()).toMatch(/› big +Alpha · recommended/);
  expect(run.screen()).toMatch(/  shared +Alpha · costs less/);
  expect(run.screen()).toMatch(/  Another model… +all models/);
  expect((await stored()).model).toEqual(BIG);
});

test("with two providers only the first row is recommended, and every row says its provider", async () => {
  const run = await atStepTwo(SHORT, ["alpha", "beta"]);
  await answers(run, "2 of 7", "\x1b");
  await finishes(run);
  expect(run.screen().match(/recommended/g)).toHaveLength(1);
  expect(run.screen()).toMatch(/› big +Alpha · recommended/);
  expect(run.screen()).toMatch(/  shared +Alpha · costs less/);
  expect(run.screen()).toMatch(/  shared +Beta\s/);
});

test("another model opens the full list, where esc goes back", async () => {
  const run = await atStepTwo(SHORT);
  await answers(run, "2 of 7", DOWN + DOWN + "\r");
  await answers(run, "esc goes back", "\x1b");
  await run.shows("2 of 7", 3);
  run.type(DOWN + DOWN + "\r");
  await answers(run, "esc goes back", "small\r");
  await finishes(run);
  expect((await stored()).model).toEqual({ provider: "alpha", modelId: "small" });
});

test.each([
  ["no row for its providers", table("beta/shared")],
  ["only ids that it no longer offers", table("alpha/retired")],
])("with %s the main model is the full list", async (_name, env) => {
  const run = await atStepTwo(env);
  await answers(run, "2 of 7");
  await finishes(run);
  expect(run.screen()).not.toContain("recommended");
  expect(run.screen()).not.toContain("retired");
});

test("/ setup keeps a main model that is not in the short list", async () => {
  await home(["alpha"], CHOSEN_SMALL);
  const run = startInTerminal(project, ["setup"], SHORT);
  for (const step of [1, 2, 3, 4, 5, 6, 7]) await answers(run, `${step} of 7`);
  expect(await run.child.exited).toBe(0);
  expect(run.screen()).toMatch(/› small +Alpha · current/);
  expect((await stored()).model).toEqual(CHOSEN_SMALL.model);
});

const EXPLAINED = [
  ["1 of 7  Connect a provider", "The service that runs the models"],
  ["2 of 7  Your main model", "Answers you and does the work"],
  ["3 of 7  Model for explore", "Reads files and searches the web"],
  ["4 of 7  Model for worker", "Changes code for the main model"],
  ["5 of 7  Model for summaries", "Shortens long conversations"],
  [`6 of 7  ${QUESTION}`, "It says which commands you must approve"],
  [`7 of 7  ${PACKAGES}`, "Outside code is read before it is installed or run"],
] as const;

test.each([
  [80, 24],
  [30, 24],
  [80, 12],
  [30, 12],
])("at %i columns and %i rows each step explains itself above its choices", async (columns, rows) => {
  await home([]);
  const run = startInTerminal(project, [], { NO_COLOR: "1" }, { columns, rows });
  const flat = () => run.display().replace(/\s+/g, " ");
  for (const [index, [title, about]] of EXPLAINED.entries()) {
    await run.shows(`${index + 1} of 7`);
    await run.shows("esc");
    while (!flat().includes(`${title} ${about}`.replace(/\s+/g, " "))) await Bun.sleep(20);
    expect(flat().indexOf("›", flat().indexOf(about))).toBeGreaterThan(0);
    run.type(index === 0 ? "alpha\r" : "\r");
    if (index === 0) await answers(run, "Enter Alpha API key", "k\r");
  }
  expect(await run.child.exited).toBe(0);
  expect(
    run
      .display()
      .split("\n")
      .every((line) => Bun.stringWidth(line) <= columns),
  ).toBe(true);
});

test("on 30 columns the summary puts each value under its label", async () => {
  await home([]);
  const run = startInTerminal(project, [], {}, { columns: 30, rows: 40 });
  await answers(run, "1 of 7", "alpha\r");
  await answers(run, "Enter Alpha API key", "k\r");
  for (const step of [2, 3, 4, 5]) await answers(run, `${step} of 7`);
  await run.shows("before they run?");
  expect(run.display().replaceAll("\n", " ")).toContain(`6 of 7  ${QUESTION}`);
  run.type("\r");
  await answers(run, "7 of 7");
  expect(await run.child.exited).toBe(0);
  const shown = run.display();
  expect(shown.split("\n").every((line) => Bun.stringWidth(line) <= 30)).toBe(true);
  expect(shown).toContain("  Explore\n      same as the main model");
  expect(shown.replace(/\s+/g, " ")).toContain("chat, notifications, cost limit and more");
});

test.each([80, 30])("at %i columns a guide left halfway says what stays set", async (columns) => {
  await home([]);
  const run = startInTerminal(project, [], {}, { columns, rows: 40 });
  await connectsAlpha(run);
  await answers(run, "3 of 7", "\x03");
  expect(await run.child.exited).toBe(130);
  const flat = run.display().replace(/\s+/g, " ");
  expect(flat).toContain("⚠ Setup stopped. This stays set: Connected Alpha Main model small · Alpha");
  expect(flat).toContain("/ goes on with the guide");
  expect(flat).not.toContain("/ setup");
  expect(flat).not.toContain("Explore same");

  const next = startInTerminal(project, [], {}, { columns, rows: 40 });
  await next.shows("3 of 7");
  expect(next.screen()).not.toContain("1 of 7");
  expect(next.screen()).not.toContain("2 of 7");
  next.type("\x03");
  expect(await next.child.exited).toBe(130);
});

test("/ setup left halfway says that / setup runs the guide again", async () => {
  await home(["alpha"], CHOSEN_SMALL);
  const run = startInTerminal(project, ["setup"]);
  await answers(run, "1 of 7");
  await answers(run, "2 of 7", "\x03");
  expect(await run.child.exited).toBe(130);
  const flat = run.display().replace(/\s+/g, " ");
  expect(flat).toContain("/ setup runs the guide again");
  expect(flat).not.toContain("goes on with the guide");
});

async function keepsAll(env: Record<string, string> = {}) {
  const run = startInTerminal(project, ["setup"], env);
  for (const step of [1, 2, 3, 4, 5, 6, 7]) await answers(run, `${step} of 7`, "\x1b");
  expect(await run.child.exited).toBe(0);
  return run.display();
}

test("esc keeps a judge that is no longer connected and does not ask for its key", async () => {
  const model = { provider: "beta", modelId: "shared" };
  await home(["beta"], { model, exploreModel: null, workerModel: null, summaryModel: null, judgeModel: JUDGE });
  const shown = await keepsAll();
  expect(shown).toContain("Checks         Judge · Alpha · not connected");
  expect(shown).not.toContain("Enter Alpha API key");
  expect(await stored()).toMatchObject({ judgeModel: JUDGE });
});

test("models of a provider that is no longer connected are marked, and slash is not ready", async () => {
  const lost = { provider: "alpha", modelId: "small" };
  const judge = lost;
  await home(["beta"], { model: lost, exploreModel: BIG, workerModel: null, summaryModel: SHARED, judgeModel: judge });
  const shown = await keepsAll(table("beta/shared"));
  expect(shown).toContain("⚠ The main model is not connected");
  expect(shown).not.toContain("slash is ready");
  expect(shown).toContain("Main model     small · Alpha · not connected");
  expect(shown).toContain("Explore        big · Alpha · not connected");
  expect(shown).toContain("Worker         same as the main model");
  expect(shown).toContain("Summaries      shared · Beta\n");
  expect(shown).toContain("Checks         small · Alpha · not connected");
  expect(shown).toContain("/ models     chooses another model");
});

test.each([
  ["two providers", ["alpha", "beta"], "shared · Alpha", "shared · Beta"],
  ["one provider", ["alpha"], "shared · Alpha\n", "shared · Beta · not connected"],
])("with %s every model name says its provider", async (_name, connected, main, explore) => {
  const own = { provider: "alpha", modelId: "shared" };
  await home(connected, { ...CHOSEN_SMALL, model: own, exploreModel: SHARED, workerModel: null, summaryModel: null });
  const shown = await keepsAll(SHORT);
  expect(shown).toContain(`Main model     ${main}`);
  expect(shown).toContain(`Explore        ${explore}`);
});

test("a guide stopped before anything is set says nothing about it", async () => {
  await home([]);
  const run = startInTerminal(project, []);
  await answers(run, "1 of 7", "\x03");
  expect(await run.child.exited).toBe(130);
  expect(run.screen()).not.toContain("Setup stopped");
});

test("on 30 columns the recommended judge is still the first row", async () => {
  await home(["anthropic", "alpha"], atStepThree("anthropic", "claude-sonnet-4-6"));
  const run = startInTerminal(project, [], { RECOMMENDED_JUDGE: "alpha" }, { columns: 30, rows: 40 });
  for (const step of [3, 4, 5]) await answers(run, `${step} of 7`);
  await run.shows("Another model", 4);
  const shown = run.display();
  expect(shown.split("\n").every((line) => Bun.stringWidth(line) <= 30)).toBe(true);
  expect(shown).toMatch(/› Judge +Alpha/);
  run.type("\x03");
  expect(await run.child.exited).toBe(130);
});

test("the step about new packages recommends Haiku, saves automatic, and can be refused a model", async () => {
  const main = { setup: "started", model: { provider: "anthropic", modelId: "claude-sonnet-4-6" } };
  await home(["anthropic"], { ...main, exploreModel: null, workerModel: null, summaryModel: null, judgeModel: "ask" });
  const run = startInTerminal(project, []);
  await run.shows(`7 of 7  ${PACKAGES}`);
  await run.shows("No model: ask me");
  expect(run.screen()).toMatch(/› Claude Haiku 5\.5 +Anthropic · recommended/);
  run.type("\r");
  expect(await run.child.exited).toBe(0);
  expect((await stored()).inspectModel).toBe("automatic");
});
