import { afterEach, expect, test } from "bun:test";
import { join } from "node:path";
import { fakeOllama } from "~test/support/fake-ollama.ts";
import { createProject } from "~test/support/project.ts";
import { startInTerminal } from "~test/support/terminal.ts";

const QUESTION = "Who checks commands before they run?";
const JUDGE = { provider: "alpha", modelId: "judge" };

let project: Awaited<ReturnType<typeof createProject>>;
let server: ReturnType<typeof fakeOllama> | undefined;
afterEach(async () => {
  await server?.stop();
  server = undefined;
  await project.remove();
});

const saved = async () => (await project.read("settings.json")).judgeModel;

async function unasked(connected = ["alpha"]) {
  project = await createProject({ connected, judge: null });
}

async function chatsWith(provider: string, modelId: string) {
  await Bun.write(join(project.home, "settings.json"), JSON.stringify({ model: { provider, modelId } }));
}

async function answering(keys: string, args = ["hello"], env = {}) {
  const run = startInTerminal(project, args, env);
  await run.shows(QUESTION);
  await run.shows("Another model");
  run.type(keys);
  return run;
}

test("the first start asks who checks commands after the provider and the model", async () => {
  await unasked([]);
  const run = startInTerminal(project, []);
  await run.shows("1 of 6  Connect a provider");
  run.type("alpha\r");
  await run.shows("Enter Alpha API key");
  run.type("k\r");
  await run.shows("2 of 6  Your main model");
  expect(run.screen()).not.toContain(QUESTION);
  run.type("\r");
  for (const step of [3, 4, 5]) {
    await run.shows(`${step} of 6`);
    expect(run.screen()).not.toContain(QUESTION);
    run.type("\r");
  }
  await run.shows(`6 of 6  ${QUESTION}`);
  run.type("\r");

  expect(await run.child.exited).toBe(0);
  expect(run.screen()).toMatch(/› Judge +tested · the provider of your chat/);
  expect(run.screen()).toMatch(/  Always ask me +no model checks/);
  expect(run.screen()).toContain("Try: / what does this folder do?");
  expect(await saved()).toEqual(JUDGE);
}, 30_000);

test("a home without a choice is asked once, and the prompt then runs", async () => {
  await unasked();
  const first = await answering("\r");
  expect(await first.child.exited).toBe(0);
  expect(first.screen()).toContain("small has seen 1: hello");

  const second = startInTerminal(project, ["again"]);
  expect(await second.child.exited).toBe(0);
  expect(second.screen()).not.toContain(QUESTION);
}, 30_000);

test("a chat asks before its first prompt", async () => {
  await unasked();
  const run = await answering("\r", ["-i"]);
  await run.shows("Judge model: alpha/judge");
  run.type("/exit\r");
  expect(await run.child.exited).toBe(0);
  expect(await saved()).toEqual(JUDGE);
}, 30_000);

test("esc takes the first row, saves it and says how to change it", async () => {
  await unasked();
  const run = await answering("\x1b[B\x1b");
  expect(await run.child.exited).toBe(0);
  expect(run.screen()).toContain("Judge model: alpha/judge · / settings judge-model changes it");
  expect(run.screen()).toContain("small has seen 1: hello");
  expect(await saved()).toEqual(JUDGE);
}, 30_000);

test("ctrl+c at the question stops the run and saves nothing", async () => {
  await unasked();
  const run = await answering("\x03");
  expect(await run.child.exited).toBe(130);
  expect(await project.read("settings.json").catch(() => ({}))).not.toHaveProperty("judgeModel");
}, 30_000);

test("esc in the list of another model returns to the question", async () => {
  await unasked();
  const run = await answering("\x1b[B\x1b[B\x1b[B");
  await run.shows("› Another model");
  run.type("\r");
  await run.shows("Choose the model that judges commands");
  run.type("\x1b");
  await run.shows(QUESTION, 2);
  run.type("Always");
  await run.shows("Filter: Always");
  run.type("\r");
  expect(await run.child.exited).toBe(0);
  expect(await saved()).toBe("ask");
}, 30_000);

test("a judge of another connected provider is offered with where the commands go", async () => {
  await unasked(["alpha", "beta"]);
  await chatsWith("beta", "shared");
  const run = await answering("\r");
  expect(await run.child.exited).toBe(0);
  expect(run.screen()).toContain("tested · through Alpha");
  expect(run.screen()).not.toContain("through Alpha, needs");
  expect(await saved()).toBe("ask");
}, 30_000);

async function chatsWithoutJudge() {
  await unasked(["beta"]);
  await chatsWith("beta", "shared");
}

test("choosing a provider that is not connected asks for its key and keeps the chat model", async () => {
  await chatsWithoutJudge();
  const run = await answering("\x1b[B\r");
  await run.shows("Enter Alpha API key");
  run.type("new-key\r");
  expect(await run.child.exited).toBe(0);
  expect(run.screen()).toContain("Judge model: alpha/judge");
  expect((await project.read("auth.json")).alpha).toEqual({ type: "api_key", key: "new-key" });
  expect(await project.read("settings.json")).toEqual({
    model: { provider: "beta", modelId: "shared" },
    judgeModel: JUDGE,
  });
}, 30_000);

test.each([
  ["esc", "\x1b"],
  ["ctrl+c", "\x03"],
])(
  "%s in the key prompt returns to the question, says why and saves nothing",
  async (_name, key) => {
    await chatsWithoutJudge();
    const run = await answering("\x1b[B\r");
    await run.shows("Enter Alpha API key");
    run.type(key);
    await run.shows(QUESTION, 2);
    expect(run.screen()).toMatch(/Alpha is not connected\s*$/m);
    expect(await saved()).toBeUndefined();
    run.type("\r");
    expect(await run.child.exited).toBe(0);
    expect(run.screen()).toContain("shared has seen 1: hello");
    expect(await project.read("auth.json")).not.toHaveProperty("alpha");
  },
  30_000,
);

test("a login that fails returns to the question with its reason", async () => {
  await chatsWithoutJudge();
  const run = await answering("\x1b[B\r", ["hello"], { LOGIN_REFUSED: "1" });
  await run.shows("Enter Alpha API key");
  run.type("k\r");
  await run.shows(QUESTION, 2);
  expect(run.screen()).toContain("Alpha is not connected: the key was refused");
  run.type("\r");
  expect(await run.child.exited).toBe(0);
  expect(await saved()).toBe("ask");
}, 30_000);

test("esc at the question never starts a login", async () => {
  await chatsWithoutJudge();
  const run = await answering("\x1b[B\x1b");
  expect(await run.child.exited).toBe(0);
  expect(run.screen()).toContain("tested · through Alpha, needs a key");
  expect(run.screen()).not.toContain("Enter Alpha API key");
  expect(await saved()).toBe("ask");
}, 30_000);

test("a chat model judge of a second connected provider is offered", async () => {
  await unasked(["alpha", "anthropic"]);
  const run = await answering("\x1b");
  expect(await run.child.exited).toBe(0);
  expect(run.screen()).toMatch(/Claude Haiku 5\.5 +tested · through Anthropic\r?\n/);
}, 30_000);

async function judgeRowOfSettings() {
  project = await createProject({ connected: ["beta"] });
  await project.save({ model: { provider: "beta", modelId: "shared" } });
  const run = startInTerminal(project, ["settings"]);
  await run.shows("esc close");
  run.type("\x1b[B".repeat(7) + " ");
  await run.shows("Choose the model that judges commands");
  run.type("Alpha, needs");
  await run.shows("Filter: Alpha, needs");
  run.type("\r");
  await run.shows("Enter Alpha API key");
  return run;
}

test("the settings list connects a provider and saves its judge", async () => {
  const run = await judgeRowOfSettings();
  run.type("new-key\r");
  await run.shows("esc close", 2);
  run.type("\x1b");
  expect(await run.child.exited).toBe(0);
  expect(await project.read("settings.json")).toMatchObject({
    model: { provider: "beta", modelId: "shared" },
    judgeModel: JUDGE,
  });
}, 30_000);

test("esc in the key prompt of the settings list returns to the list", async () => {
  const run = await judgeRowOfSettings();
  run.type("\x1b");
  await run.shows("Choose the model that judges commands", 2);
  expect(run.screen()).toMatch(/Alpha is not connected\s*$/m);
  run.type("\x1b");
  await run.shows("esc close", 2);
  run.type("\x1b");
  expect(await run.child.exited).toBe(0);
  expect((await project.read("auth.json")).alpha).toBeUndefined();
  expect(await saved()).toBe("automatic");
}, 30_000);

test("a typed judge of a provider that is not connected says how to connect it", async () => {
  project = await createProject({ connected: ["beta"] });
  const { stderr, exitCode } = await project.run("report", ["settings", "judge-model", "alpha/judge"]);
  expect(exitCode).toBe(1);
  expect(stderr).toContain("Alpha is not connected. Run / providers to connect it.");
}, 30_000);

test("with only a local model the first row is to always ask", async () => {
  server = fakeOllama();
  await unasked([]);
  const login = { type: "api_key", env: { OLLAMA_ADDRESS: server.url.origin } };
  await Bun.write(join(project.home, "auth.json"), JSON.stringify({ ollama: login }));
  await chatsWith("ollama", "tiny:latest");
  const run = await answering("\x1b", ["-i"]);
  await run.shows("Judge model: ask");
  run.type("/exit\r");
  expect(await run.child.exited).toBe(0);
}, 30_000);

test("without a terminal nothing is asked and nothing is saved", async () => {
  await unasked();
  const { stdout, stderr, exitCode } = await project.run("report", ["hello"]);
  expect(exitCode).toBe(0);
  expect(stdout).toContain("small has seen 1: hello");
  expect(stderr).not.toContain(QUESTION);
  expect(await project.read("settings.json").catch(() => ({}))).not.toHaveProperty("judgeModel");
}, 30_000);

test("with ask first off nothing is asked", async () => {
  await unasked();
  await Bun.write(join(project.home, "settings.json"), JSON.stringify({ asksBeforeRisky: false }));
  const run = startInTerminal(project, ["hello"]);
  expect(await run.child.exited).toBe(0);
  expect(run.screen()).not.toContain(QUESTION);
}, 30_000);

test.each([
  ["a tested classifier runs a harmless command", "automatic", "went"],
  ["always ask me asks without a model", "ask", "is not an obvious read"],
])(
  "%s",
  async (_name, judge, expected) => {
    project = await createProject({ judge });
    await Bun.write(join(project.folder, "go"), "");
    const run = startInTerminal(project, ["go"], { FAUX_SCRIPT: "step" });
    await run.shows(expected);
    if (judge === "ask") run.type("\x1b");
    expect(await run.child.exited).toBe(0);
  },
  30_000,
);

test("the setting takes ask as a value", async () => {
  project = await createProject();
  const { stderr } = await project.run("report", ["settings", "judge-model", "ask"]);
  expect(stderr).toBe("judge-model: ask\n");
  expect(await saved()).toBe("ask");
});
