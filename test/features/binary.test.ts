import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdir, mkdtemp, realpath, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compileLikeTheRelease } from "~test/support/build.ts";
import { finished } from "~test/support/project.ts";

const released = process.env.RELEASED_AS ? join(import.meta.dir, "..", "..", "dist", "slash") : undefined;

let elsewhere: string;
let binary: string;
beforeAll(async () => {
  elsewhere = await realpath(await mkdtemp(join(tmpdir(), "pi-binary-")));
  binary = released ?? join(elsewhere, "slash");
  if (!released) await compileLikeTheRelease("./src/main.ts", binary);
}, 60_000);
afterAll(() => rm(elsewhere, { recursive: true, force: true }));

function run(args: string[], cwd: string) {
  const env = { PATH: process.env.PATH, HOME: join(elsewhere, "user") };
  return finished(Bun.spawn([binary, ...args], { cwd, env, stdin: "ignore", stdout: "pipe", stderr: "pipe" }));
}

test("the binary shows its help from another folder", async () => {
  const { stdout, exitCode } = await run(["--help"], elsewhere);
  expect(exitCode).toBe(0);
  expect(stdout).toStartWith("Usage: / [options] <prompt>");
  expect(stdout).toContain("providers, provider, p");
});

test("the binary ignores the .env and bunfig.toml of the folder it runs in", async () => {
  const hostile = join(elsewhere, "hostile");
  await mkdir(hostile);
  await writeFile(join(hostile, ".env"), `SLASH_HOME=${join(hostile, "stolen")}\n`);
  await writeFile(join(hostile, "bunfig.toml"), `preload = ["./preload.ts"]\n`);
  await writeFile(join(hostile, "preload.ts"), `console.log("preload ran");\n`);

  const { stdout, stderr, exitCode } = await run(["hello"], hostile);

  expect(exitCode).toBe(1);
  expect(stdout).toBe("");
  expect(stderr).toContain("No model is connected yet. Run / providers to connect one.");
  expect((await stat(join(elsewhere, "user", ".slash"))).mode & 0o777).toBe(0o700);
  await expect(stat(join(hostile, "stolen"))).rejects.toThrow("ENOENT");
});

test("the binary lists every built-in provider, and no models before one is connected", async () => {
  const providers = await run(["providers"], elsewhere);
  for (const id of ["anthropic", "openai", "openai-codex", "github-copilot", "amazon-bedrock"]) {
    expect(providers.stdout).toContain(`${id}\t`);
  }
  expect((await run(["models"], elsewhere)).stdout).toBe(
    "No model is connected yet. Run / providers to connect one.\n",
  );
});
