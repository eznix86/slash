import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdir, mkdtemp, realpath, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { finished } from "~test/support/project.ts";

const repository = join(import.meta.dir, "..", "..");
const binary = join(repository, "dist", "slash");

let elsewhere: string;
beforeAll(async () => {
  const build = Bun.spawn([process.execPath, "run", "build"], { cwd: repository, stdout: "pipe", stderr: "pipe" });
  const { exitCode, stderr } = await finished(build);
  if (exitCode !== 0) throw new Error(stderr);
  elsewhere = await realpath(await mkdtemp(join(tmpdir(), "pi-binary-")));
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
  expect(stderr).toContain("Anthropic is not connected. Run / providers.");
  expect((await stat(join(elsewhere, "user", ".slash"))).mode & 0o777).toBe(0o700);
  await expect(stat(join(hostile, "stolen"))).rejects.toThrow("ENOENT");
});

test("the binary lists every built-in provider, and no models before one is connected", async () => {
  const providers = await run(["providers"], elsewhere);
  for (const id of ["anthropic", "openai", "openai-codex", "github-copilot", "amazon-bedrock"]) {
    expect(providers.stdout).toContain(`${id}\t`);
  }
  expect((await run(["models"], elsewhere)).stdout).toBe("No provider is connected. Run / providers.\n");
});
