import { afterAll, expect, setDefaultTimeout, test } from "bun:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import { NodeExecutionEnv } from "@earendil-works/pi-durable/env/node";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, mkdtempDisposable, readFile, realpath, rm, symlink } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { sandboxedEnv } from "~/agent/sandbox-env.ts";
import { systemRuntime } from "~/sandbox/runtime.ts";
import { createSandbox } from "~/sandbox/sandbox.ts";
import { callerOf } from "~/sandbox/types.ts";
import { canSandbox } from "~test/support/sandbox.ts";

setDefaultTimeout(30_000);

const runtime = systemRuntime();
afterAll(() => runtime.stop());

async function place() {
  const root = await realpath(await mkdtemp(join(tmpdir(), "slash-own-places-")));
  const [project, slashHome] = [join(root, "project"), join(root, "slash")];
  await mkdir(project);
  await mkdir(slashHome);
  const file = join(slashHome, "sandbox.json");
  const sandbox = createSandbox({
    runtime,
    project,
    slashHome,
    ruleFiles: [file],
    person: () => false,
    isOn: async () => true,
    granted: async () => [],
    ask: async () => ({ kind: "nobody" }),
    warn: () => {},
  });
  await sandbox.isActive();
  const env = sandboxedEnv(sandbox, new NodeExecutionEnv({ cwd: project }), callerOf(1));
  return {
    root,
    project,
    file,
    rules: (files: { write?: string[]; hide?: string[] }) => Bun.write(file, JSON.stringify({ files })),
    async run(line: string) {
      let output = "";
      await env.exec(line, { onOutput: (text) => void (output += text) }, context);
      return output;
    },
    [Symbol.asyncDispose]: () => rm(root, { recursive: true, force: true }),
  };
}

test.skipIf(!canSandbox)("a hidden folder is not read, by its name or through a link", async () => {
  await using at = await place();
  const hidden = join(at.root, "private");
  await Bun.write(join(hidden, "token"), "made-up-token\n");
  await symlink(hidden, join(at.project, "link"));
  await at.rules({ hide: [hidden] });
  for (const path of [join(hidden, "token"), "link/token"]) {
    expect(await at.run(`cat ${path}`)).not.toContain("made-up-token");
  }
});

test.skipIf(!canSandbox)("hide wins over write, inside the project too", async () => {
  await using at = await place();
  const hidden = join(at.project, "private");
  await Bun.write(join(hidden, "token"), "made-up-token\n");
  await at.rules({ write: [hidden], hide: [hidden] });
  expect(await at.run("cat private/token; echo x > private/new; rm private/token")).not.toContain("made-up-token");
  expect(existsSync(join(hidden, "new"))).toBe(false);
  expect(existsSync(join(hidden, "token"))).toBe(true);
});

test.skipIf(process.platform !== "darwin")("on macOS, a folder is hidden that appears after the rule", async () => {
  await using at = await place();
  const hidden = join(at.project, "later");
  await at.rules({ hide: [hidden] });
  const output = await at.run("mkdir -p later; echo made-up-token > later/token; cat later/token");
  expect(output).not.toContain("made-up-token\n");
  expect(existsSync(join(hidden, "token"))).toBe(false);
});

test.skipIf(process.platform !== "darwin")("on macOS, another case of the name hides the same folder", async () => {
  await using at = await place();
  await Bun.write(join(at.root, "Private/token"), "made-up-token\n");
  await at.rules({ hide: [join(at.root, "private")] });
  expect(await at.run(`cat ${at.root}/Private/token`)).not.toContain("made-up-token");
});

test.skipIf(!canSandbox)("a write folder opens, and what runs later in it stays shut", async () => {
  await using outside = await mkdtempDisposable(
    join(process.platform === "darwin" ? "/Users/Shared" : homedir(), "slash-sandbox-test-"),
  );
  await using at = await place();
  await Bun.write(join(outside.path, "repo/.git/hooks/keep"), "");
  await Bun.write(join(outside.path, ".zshrc"), "old\n");
  await at.rules({ write: [outside.path] });
  await at.run(`cd ${outside.path}; echo hi > written; echo x > repo/.git/hooks/pre-commit; echo new > .zshrc`);
  expect(await readFile(join(outside.path, "written"), "utf8")).toBe("hi\n");
  expect(existsSync(join(outside.path, "repo/.git/hooks/pre-commit"))).toBe(false);
  expect(await readFile(join(outside.path, ".zshrc"), "utf8")).toBe("old\n");
});

test.skipIf(!canSandbox)(
  "a command changes no rules file, not through the project that it links to either",
  async () => {
    await using at = await place();
    const kept = join(at.project, "rules.json");
    await Bun.write(kept, "{}");
    await symlink(kept, at.file);
    await at.run('echo \'{"sites":{"allow":["a.test"]}}\' > rules.json; rm rules.json');
    expect(await readFile(kept, "utf8")).toBe("{}");
  },
);
