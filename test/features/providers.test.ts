import { afterEach, expect, test } from "bun:test";
import { stat } from "node:fs/promises";
import { join } from "node:path";
import { openHome } from "~/config/home.ts";
import { createProject, finished } from "~test/support/project.ts";
import { startInTerminal } from "~test/support/terminal.ts";

let project: Awaited<ReturnType<typeof createProject>>;
afterEach(() => project.remove());

test("an API key in the environment does not connect a provider", async () => {
  project = await createProject({ connected: [] });
  const run = (args: string[]) =>
    finished(
      Bun.spawn([...project.command, ...args], {
        cwd: project.folder,
        env: { ...project.env("report"), ALPHA_API_KEY: "from-the-environment" },
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
      }),
    );

  const answer = await run(["hello"]);
  expect(answer.exitCode).toBe(1);
  expect(answer.stdout).toBe("");
  expect(answer.stderr).toEndWith("/: No model is connected yet. Run / providers to connect one.\n");
  expect((await run(["models"])).stdout).toBe("No model is connected yet. Run / providers to connect one.\n");
  expect((await run(["providers"])).stdout).toContain("alpha\tAlpha\n");
});

test("without a terminal, providers and models print plain lists with what is connected and current", async () => {
  project = await createProject();
  const providers = await project.run("report", ["providers"]);
  expect(providers.exitCode).toBe(0);
  expect(providers.stdout).toStartWith("alpha\tAlpha\tconnected\n");
  expect(providers.stdout).toContain("gamma\tGamma\n");

  const models = await project.run("report", ["Models"]);
  expect(models.stdout).toBe(
    "alpha/small\tAlpha: small\tcurrent\nalpha/big\tAlpha: big\nalpha/shared\tAlpha: shared\n",
  );
});

test("--model takes an id that one connected provider has, and refuses an ambiguous one", async () => {
  project = await createProject();
  expect((await project.run("report", ["--model", "shared", "one"])).stdout).toBe("shared has seen 1: one\n");

  await Bun.write(
    join(project.home, "auth.json"),
    JSON.stringify({ alpha: { type: "api_key", key: "k" }, beta: { type: "api_key", key: "k" } }),
  );
  const ambiguous = await project.run("report", ["--model", "shared", "two"]);
  expect(ambiguous.exitCode).toBe(1);
  expect(ambiguous.stderr).toContain("The model shared is ambiguous. Use one of: alpha/shared, beta/shared");
  expect((await project.run("report", ["--model", "beta/shared", "two"])).stdout).toBe("shared has seen 2: two\n");
}, 30_000);

test("a chosen model is saved and applies to a continued session", async () => {
  project = await createProject();
  expect((await project.run("report", ["first"])).stdout).toBe("small has seen 1: first\n");

  const picking = startInTerminal(project, ["models"]);
  await picking.shows("Choose the default model");
  picking.type("big");
  await picking.shows("alpha/big");
  picking.type("\r");
  expect(await picking.child.exited).toBe(0);

  expect((await project.read("settings.json")).model).toEqual({ provider: "alpha", modelId: "big" });
  expect((await project.run("report", ["second"])).stdout).toBe("big has seen 2: second\n");
}, 30_000);

test("a pasted API key is stored privately and hidden, then the first connection offers the models", async () => {
  project = await createProject({ connected: [] });
  const run = startInTerminal(project, ["providers"]);
  await run.shows("Choose a provider");
  run.type("alpha");
  run.type("\r");
  await run.shows("Enter Alpha API key");
  run.type("sk-secret-value");
  run.type("\r");
  await run.shows("Choose the default model");
  run.type("\r");
  expect(await run.child.exited).toBe(0);
  expect(run.screen()).toContain("Try: / what does this folder do?");

  expect(await project.read("auth.json")).toEqual({ alpha: { type: "api_key", key: "sk-secret-value" } });
  expect((await stat(join(project.home, "auth.json"))).mode & 0o777).toBe(0o600);
  expect(run.screen()).not.toContain("sk-secret-value");
}, 30_000);

test("the paste prompt closes when the browser callback wins", async () => {
  project = await createProject({ connected: [] });
  const run = startInTerminal(project, ["providers"], { GAMMA_CALLBACK: "arrives" });
  await run.shows("Choose a provider");
  run.type("gamma");
  run.type("\r");
  await run.shows("Paste the redirect URL");
  await run.shows("Choose the default model");
  run.type("\r");
  expect(await run.child.exited).toBe(0);
  expect((await project.read("auth.json")).gamma.access).toBe("from-callback");
}, 30_000);

test("a pasted redirect finishes the sign-in while the callback still listens", async () => {
  project = await createProject();
  const run = startInTerminal(project, ["providers"]);
  await run.shows("Choose a provider");
  run.type("gamma");
  run.type("\r");
  await run.shows("Paste the redirect URL");
  run.type("pasted-code");
  run.type("\r");
  expect(await run.child.exited).toBe(0);
  expect((await project.read("auth.json")).gamma.access).toBe("pasted-code");
}, 30_000);

test("Claude signs in by copying a code, and a code from another login is refused", async () => {
  project = await createProject();
  const run = startInTerminal(project, ["providers"]);
  await run.shows("Choose a provider");
  run.type("anthropic");
  run.type("\r");
  await run.shows("Connect Anthropic");
  run.type("\r");
  await run.shows("redirect_uri=https%3A%2F%2Fplatform.claude.com%2Foauth%2Fcode%2Fcallback");
  await run.shows("Paste the");
  await run.shows("› ");
  run.type("code#state-of-another-login");
  run.type("\r");
  expect(await run.child.exited).toBe(1);
  expect(run.screen()).toContain("OAuth state mismatch");
  expect(run.screen()).toContain("Run / providers to try again.");
  expect(Object.keys(await project.read("auth.json"))).toEqual(["alpha"]);
}, 30_000);

test("Ctrl+C during a sign-in exits 130 and stores nothing", async () => {
  project = await createProject({ connected: [] });
  const run = startInTerminal(project, ["providers"]);
  await run.shows("Choose a provider");
  run.type("gamma");
  run.type("\r");
  await run.shows("Paste the redirect URL");
  run.type("\x03");
  expect(await run.child.exited).toBe(130);
  expect(await project.read("auth.json")).toEqual({});
}, 30_000);

test("a connected provider can be disconnected", async () => {
  project = await createProject();
  const run = startInTerminal(project, ["providers"]);
  await run.shows("Choose a provider");
  run.type("\r");
  await run.shows("Disconnect");
  run.type("\x1b[B");
  run.type("\r");
  expect(await run.child.exited).toBe(0);
  expect(await project.read("auth.json")).toEqual({});
}, 30_000);

async function passes(run: ReturnType<typeof startInTerminal>) {
  for (const step of [3, 4, 5]) {
    await run.shows(`${step} of 5`);
    run.type("\r");
  }
}

test("on a terminal, a run for a provider that is not connected goes to its sign-in", async () => {
  project = await createProject({ connected: [] });
  await project.save({ asksBeforeRisky: false });
  const run = startInTerminal(project, ["hello"]);
  await run.shows("1 of 5  Connect a provider");
  expect(run.display()).toMatch(/▀{11}\n\n1 of 5  Connect a provider/);
  run.type("alpha");
  run.type("\r");
  await run.shows("Enter Alpha API key");
  run.type("k");
  run.type("\r");
  await run.shows("2 of 5  Your main model");
  run.type("\r");
  await passes(run);
  expect(await run.child.exited).toBe(0);
  expect(run.screen()).toContain("small has seen 1: hello");
  const next = startInTerminal(project, ["again"]);
  expect(await next.child.exited).toBe(0);
  expect(next.screen()).not.toContain("▀▀▀");
}, 30_000);

test("on a terminal with nothing connected, / alone leads to a provider and a model", async () => {
  project = await createProject({ connected: [] });
  await project.save({ asksBeforeRisky: false });
  const run = startInTerminal(project, []);
  await run.shows("1 of 5  Connect a provider");
  run.type("alpha");
  run.type("\r");
  await run.shows("Enter Alpha API key");
  run.type("k");
  run.type("\r");
  await run.shows("2 of 5  Your main model");
  run.type("\r");
  await passes(run);
  expect(await run.child.exited).toBe(0);
  expect(run.screen()).toContain("Try: / what does this folder do?");
  expect(run.screen()).not.toContain("Words. A first word");
}, 30_000);

test("with nothing connected, --model says so, and on a terminal connects before it reads the name", async () => {
  project = await createProject({ connected: [] });
  await project.save({ asksBeforeRisky: false });
  const piped = await project.run("report", ["--model", "big", "hello"]);
  expect(piped.stderr).toEndWith("/: No model is connected yet. Run / providers to connect one.\n");

  const run = startInTerminal(project, ["--model", "big", "hello"]);
  await run.shows("1 of 5  Connect a provider");
  run.type("alpha");
  run.type("\r");
  await run.shows("Enter Alpha API key");
  run.type("k");
  run.type("\r");
  await run.shows("2 of 5  Your main model");
  run.type("\r");
  await passes(run);
  expect(await run.child.exited).toBe(0);
  expect(run.screen()).toContain("big has seen 1: hello");
}, 30_000);

async function elsewhereConnected(saved?: { provider: string; modelId: string }) {
  const created = await createProject({ connected: [saved ? "alpha" : "beta"] });
  if (saved) await Bun.write(join(created.home, "settings.json"), JSON.stringify({ model: saved }));
  return created;
}

test("without a terminal, a run whose default provider is not connected points to the models", async () => {
  project = await elsewhereConnected();
  const { stdout, stderr, exitCode } = await project.run("report", ["hello"]);
  expect(exitCode).toBe(1);
  expect(stdout).toBe("");
  expect(stderr).toEndWith("/: Alpha is not connected. Choose a model with / models.\n");
});

test("without a terminal, a saved model of a disconnected provider points to the models", async () => {
  project = await elsewhereConnected({ provider: "beta", modelId: "shared" });
  const { stderr, exitCode } = await project.run("report", ["hello"]);
  expect(exitCode).toBe(1);
  expect(stderr).toEndWith("/: Beta is not connected. Choose a model with / models.\n");
});

test("on a terminal, the models of the connected providers are offered and the choice is used", async () => {
  project = await elsewhereConnected();
  const run = startInTerminal(project, ["hello"]);
  await run.shows("Choose the default model");
  run.type("\r");
  expect(await run.child.exited).toBe(0);
  expect(run.screen()).toContain("shared has seen 1: hello");
  expect((await project.read("settings.json")).model).toEqual({ provider: "beta", modelId: "shared" });
}, 30_000);

test("the device ID of this installation stays the same", async () => {
  project = await createProject();
  const previous = process.env.SLASH_HOME;
  process.env.SLASH_HOME = project.home;
  try {
    const first = (await openHome()).deviceId();
    expect(first).toMatch(/^[0-9a-f-]{36}$/);
    expect((await openHome()).deviceId()).toBe(first);
  } finally {
    if (previous === undefined) delete process.env.SLASH_HOME;
    else process.env.SLASH_HOME = previous;
  }
});
