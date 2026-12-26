import { afterEach, expect, test } from "bun:test";
import { join } from "node:path";
import { createProject } from "~test/support/project.ts";
import { fakeOllama } from "~test/support/fake-ollama.ts";
import { startInTerminal } from "~test/support/terminal.ts";

const hub = "hf.co/bartowski/Qwen_Qwen3.5-0.8B-GGUF:Qwen_Qwen3.5-0.8B-Q6_K.gguf";
const nowhere = "http://127.0.0.1:1";

let project: Awaited<ReturnType<typeof createProject>>;
let server: ReturnType<typeof fakeOllama> | undefined;
afterEach(async () => {
  await server?.stop();
  server = undefined;
  await project.remove();
});

async function connected(address: string, { others = [] as string[], model = undefined as string | undefined } = {}) {
  project = await createProject({ connected: [] });
  const logins = Object.fromEntries(others.map((id) => [id, { type: "api_key", key: "k" }]));
  await Bun.write(
    join(project.home, "auth.json"),
    JSON.stringify({ ...logins, ollama: { type: "api_key", env: { OLLAMA_ADDRESS: address } } }),
  );
  if (model) {
    await Bun.write(
      join(project.home, "settings.json"),
      JSON.stringify({ model: { provider: "ollama", modelId: model } }),
    );
  }
}

async function connecting(typed: string) {
  project = await createProject({ connected: [] });
  const run = startInTerminal(project, ["providers"]);
  await run.shows("Choose a provider");
  run.type("ollama");
  run.type("\r");
  await run.shows("Ollama server address");
  run.type(typed);
  run.type("\r");
  return run;
}

test("connecting stores the address, with a scheme and without the API path, and asks for no key", async () => {
  server = fakeOllama();
  const run = await connecting(`${server.url.host}/v1/`);
  await run.shows("Choose the default model");
  run.type("\r");
  expect(await run.child.exited).toBe(0);
  expect(await project.read("auth.json")).toEqual({
    ollama: { type: "api_key", env: { OLLAMA_ADDRESS: server.url.origin } },
  });
  expect((await project.read("settings.json")).model).toEqual({ provider: "ollama", modelId: "tiny:latest" });
}, 30_000);

test("connecting to an address where Ollama does not answer says how to start it and stores nothing", async () => {
  const run = await connecting(nowhere);
  expect(await run.child.exited).toBe(1);
  expect(run.screen()).toContain(`Ollama does not answer at ${nowhere}. Start it with ollama serve.`);
  expect(await project.read("auth.json")).toEqual({});
}, 30_000);

test("the models are read each time, and only chat models with tools are offered", async () => {
  server = fakeOllama();
  await connected(server.url.origin);
  expect((await project.run("report", ["models"])).stdout).toBe("ollama/tiny:latest\tOllama: tiny:latest\n");

  server.models[hub] = { capabilities: ["completion", "tools"] };
  server.models["words-only"] = { capabilities: ["completion"] };
  server.models["vectors"] = { capabilities: ["embedding"] };
  expect((await project.run("report", ["models"])).stdout).toBe(
    `ollama/tiny:latest\tOllama: tiny:latest\nollama/${hub}\tOllama: ${hub}\n`,
  );
});

test("with no model that has tools, one line says how to get one and the others still work", async () => {
  server = fakeOllama({ "words-only": { capabilities: ["completion"] } });
  await connected(server.url.origin, { others: ["beta"] });
  const models = await project.run("report", ["models"]);
  expect(models.exitCode).toBe(0);
  expect(models.stdout).toBe("beta/shared\tBeta: shared\n");
  expect(models.stderr).toBe("warning: Ollama has no model that can use tools. Get one with ollama pull <model>.\n");
});

test("a stopped Ollama gives one short warning and the other models at once", async () => {
  await connected(nowhere, { others: ["beta"] });
  const models = await project.run("report", ["models"]);
  expect(models.stdout).toBe("beta/shared\tBeta: shared\n");
  expect(models.stderr).toBe(`warning: Ollama does not answer at ${nowhere}. Start it with ollama serve.\n`);
});

test("a server that never answers holds the list for about a second", async () => {
  server = fakeOllama();
  server.hang = true;
  await connected(server.url.origin, { others: ["beta"] });
  const started = performance.now();
  const models = await project.run("report", ["models"]);
  expect(performance.now() - started).toBeLessThan(3000);
  expect(models.stdout).toBe("beta/shared\tBeta: shared\n");
  expect(models.stderr).toContain("Ollama does not answer");
});

test("help and another provider's run send nothing to Ollama", async () => {
  server = fakeOllama();
  await connected(server.url.origin, { others: ["beta"] });
  await project.run("report", ["help"]);
  await project.run("report", ["--model", "beta/shared", "hello"]);
  expect(server.requests).toEqual([]);
});

test("a run with a hub model name calls the tool and shows the thinking, over the OpenAI API", async () => {
  server = fakeOllama({ [hub]: { capabilities: ["completion", "tools", "thinking"] } });
  server.context = 32_768;
  server.answers = [
    { reasoning: "I list the folder.", tool: { name: "bash", arguments: { command: "echo listed-here" } } },
    { content: "There is one file." },
  ];
  await connected(server.url.origin);
  const run = await project.run("report", ["--model", `ollama/${hub}`, "list the files"]);

  expect(run.stderr).not.toContain("context");
  expect(run.stdout).toContain("There is one file.");
  expect(run.exitCode).toBe(0);
  const [first, second] = server.chats;
  expect(first).toMatchObject({ model: hub, stream: true, stream_options: { include_usage: true } });
  expect(first.messages[0].role).toBe("system");
  expect(first).not.toHaveProperty("max_tokens");
  expect(first).not.toHaveProperty("max_completion_tokens");
  expect(first).not.toHaveProperty("store");
  expect(first).not.toHaveProperty("reasoning_effort");
  expect(second.messages.at(-1)).toMatchObject({ role: "tool" });
  expect(second.messages.at(-1).content).toContain("listed-here");
  expect(second.messages.at(-2).reasoning).toBe("I list the folder.");
}, 30_000);

test("a saved Ollama model with a small context is loaded and warned about once", async () => {
  server = fakeOllama({ [hub]: { capabilities: ["completion", "tools"] } });
  server.context = 4096;
  await connected(server.url.origin, { model: hub });
  const run = await project.run("report", ["hello"]);
  expect(run.exitCode).toBe(0);
  expect(run.stdout).toBe("Done.\n");
  expect(run.stderr.match(/only 4096 tokens/g)).toHaveLength(1);
  expect(run.stderr).toContain("Raise OLLAMA_CONTEXT_LENGTH");
  expect(server.requests.indexOf("/api/generate")).toBeLessThan(server.requests.indexOf("/v1/chat/completions"));
}, 30_000);

test("a run on a stopped Ollama says how to start it", async () => {
  await connected(nowhere, { model: "tiny:latest" });
  const run = await project.run("report", ["hello"]);
  expect(run.exitCode).toBe(1);
  expect(run.stdout).toBe("");
  expect(run.stderr).toEndWith(`/: Ollama does not answer at ${nowhere}. Start it with ollama serve.\n`);
});
