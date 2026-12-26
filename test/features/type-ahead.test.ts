import { afterEach, expect, test } from "bun:test";
import { createProject } from "~test/support/project.ts";
import { startInTerminal } from "~test/support/terminal.ts";

let project: Awaited<ReturnType<typeof createProject>>;
afterEach(() => project.remove());

async function signIn(env: Record<string, string> = {}) {
  project = await createProject({ connected: [] });
  const run = startInTerminal(project, ["providers"], { LOGIN_DELAY_MS: "400", ...env });
  await run.shows("Choose a provider");
  run.type("alpha");
  return run;
}

async function storesKeyUnseen(run: ReturnType<typeof startInTerminal>) {
  await run.shows("Choose the default model");
  run.type("\r");
  expect(await run.child.exited).toBe(0);
  expect((await project.read("auth.json")).alpha.key).toBe("sk-secret-value");
  expect(run.screen()).not.toContain("secret");
}

test("a key pasted before the secret prompt opens is not echoed and not lost", async () => {
  const run = await signIn();
  run.type("\r");
  await run.shows("Preparing the sign-in");
  run.type("sk-secret-value\r");
  await storesKeyUnseen(run);
}, 30_000);

test("keys that arrive in one read with the choice go to the next prompt", async () => {
  const run = await signIn();
  run.type("\rsk-secret-value\r");
  await storesKeyUnseen(run);
}, 30_000);

test("Ctrl+C between two prompts of a sign-in exits 130", async () => {
  const run = await signIn({ LOGIN_DELAY_MS: "1500" });
  run.type("\r");
  await run.shows("Preparing the sign-in");
  run.type("\x03");
  expect(await run.child.exited).toBe(130);
  expect(await project.read("auth.json")).toEqual({});
}, 10_000);
