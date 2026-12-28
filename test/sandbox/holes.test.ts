import { afterAll, expect, setDefaultTimeout, test } from "bun:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import { NodeExecutionEnv } from "@earendil-works/pi-durable/env/node";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { sandboxedEnv } from "~/agent/sandbox-env.ts";
import { hiddenPlaces } from "~/sandbox/hidden.ts";
import { rulesFor } from "~/sandbox/rules.ts";
import { systemRuntime } from "~/sandbox/runtime.ts";
import { createSandbox, type SandboxOptions } from "~/sandbox/sandbox.ts";
import { recordsHidden } from "~/sandbox/tracked-hidden.ts";
import { callerOf } from "~/sandbox/types.ts";
import { canSandbox } from "~test/support/sandbox.ts";

setDefaultTimeout(30_000);

const runtime = systemRuntime();
afterAll(() => runtime.stop());

const onMac = test.skipIf(process.platform !== "darwin");

async function folderIn(parent: string) {
  const root = await realpath(await mkdtemp(join(parent, "slash-sandbox-test-")));
  return { root, [Symbol.asyncDispose]: () => rm(root, { recursive: true, force: true }) };
}

const outside = () => folderIn("/Users/Shared");

async function running(project: string, slashHome: string, more: Partial<SandboxOptions> = {}) {
  const sandbox = createSandbox({
    runtime,
    project,
    slashHome,
    ruleFiles: [join(slashHome, "sandbox.json")],
    person: () => false,
    isOn: async () => true,
    granted: async () => [],
    ask: async () => ({ kind: "nobody" }),
    warn: () => {},
    ...more,
  });
  await sandbox.isActive();
  const env = sandboxedEnv(sandbox, new NodeExecutionEnv({ cwd: project }), callerOf(1));
  return async (line: string) => {
    let output = "";
    const done = await env.exec(line, { onOutput: (text) => void (output += text) }, context);
    return done.ok ? output : `${output}${done.error.message}`;
  };
}

const rulesIn = (slashHome: string, files: { write?: string[]; hide?: string[] }) =>
  Bun.write(join(slashHome, "sandbox.json"), JSON.stringify({ files }));

onMac("in the copy of a job, a hidden place of the project, other copies and undo stores are not read", async () => {
  await using at = await folderIn(tmpdir());
  const [original, slashHome] = [join(at.root, "app"), join(at.root, "slash")];
  const copy = join(slashHome, "_copies/mine/app");
  const files = {
    here: join(copy, "private/token"),
    other: join(slashHome, "_copies/other/app/private/token"),
    undo: join(slashHome, "made-folder/undo/token"),
    store: join(slashHome, "_copies/mine/_job/token"),
  };
  for (const file of Object.values(files)) await Bun.write(file, "made-up-token\n");
  await Bun.write(join(original, "private/token"), "made-up-token\n");
  await Bun.write(join(copy, "open"), "seen\n");
  await rulesIn(slashHome, { hide: [join(original, "private")] });
  const run = await running(copy, slashHome, { copy: { original, copy } });
  expect(await run("cat open")).toBe("seen\n");
  for (const file of Object.values(files)) expect(await run(`cat ${file}`)).not.toContain("made-up-token");
  expect(await run("cat private/token")).toContain(`${JSON.stringify(join(original, "private"))} in files.hide`);
});

onMac("a name with brackets in hide means that folder only", async () => {
  await using at = await folderIn(tmpdir());
  const [project, slashHome] = [join(at.root, "project"), join(at.root, "slash")];
  await Bun.write(join(project, "app/[id]/token"), "made-up-token\n");
  await Bun.write(join(project, "app/i/page"), "seen\n");
  await rulesIn(slashHome, { hide: [join(project, "app/[id]")] });
  const run = await running(project, slashHome);
  expect(await run("cat 'app/[id]/token'")).not.toContain("made-up-token\n");
  expect(await run("cat app/i/page")).toBe("seen\n");
});

onMac("a name with brackets in write opens no other folder, neither .ssh nor a rules file", async () => {
  await using at = await outside();
  const [home, slashHome] = [join(at.root, "home"), join(at.root, "home/.slash")];
  const keys = join(home, ".ssh/authorized_keys");
  const rules = join(slashHome, "sandbox.json");
  const page = join(at.root, "app/[id]/page");
  for (const file of [keys, rules, page, join(at.root, "app/i/page")]) await Bun.write(file, "old\n");
  const written = [join(home, ".ss[h]/authorized_keys"), join(home, ".slas[h]/sandbox.json"), join(page, "..")];
  const own = { write: written.map((value) => ({ value, written: value, file: "rules" })), hide: [] };
  const { filesystem } = rulesFor({ project: undefined, slashHome, home, own });
  await runtime.start(async () => false);
  const files = [keys, rules, page, join(at.root, "app/i/page")];
  const line = files.map((file) => `echo new > '${file}'`).join("; ");
  const wrapped = await runtime.wrap(line, filesystem, undefined);
  await Bun.spawn(["/bin/bash", "-c", wrapped.line], { stderr: "ignore" }).exited;
  await wrapped.finish(false);
  const now = await Promise.all(files.map((file) => readFile(file, "utf8")));
  expect(now).toEqual(["old\n", "old\n", "new\n", "old\n"]);
});

onMac("a write folder that is or lies in .git or .claude keeps what runs later shut", async () => {
  await using at = await outside();
  const [project, slashHome] = [join(at.root, "project"), join(at.root, "slash")];
  const git = join(at.root, "repo/.git");
  const claude = join(at.root, "repo/.claude");
  const shut = [
    join(git, "hooks/pre-commit"),
    join(git, "config"),
    join(git, "modules/sub/hooks/pre-commit"),
    join(claude, "commands/run.md"),
    join(claude, "agents/one.md"),
    join(claude, "settings.json"),
  ];
  const open = [join(git, "description"), join(claude, "notes.md")];
  for (const file of [...shut, ...open]) await Bun.write(file, "old\n");
  await mkdir(project);
  await rulesIn(slashHome, { write: [git, claude] });
  const run = await running(project, slashHome);
  await run([...shut, ...open].map((file) => `echo new > ${file}`).join("; "));
  for (const file of shut) expect([file, await readFile(file, "utf8")]).toEqual([file, "old\n"]);
  for (const file of open) expect(await readFile(file, "utf8")).toBe("new\n");
});

onMac("slash in its own home writes no rules file, also none that is not there yet", async () => {
  await using at = await folderIn(tmpdir());
  const slashHome = join(at.root, "slash");
  await mkdir(join(slashHome, "made-folder"), { recursive: true });
  const run = await running(slashHome, slashHome);
  const missing = ["sandbox.json", "made-folder/sandbox.json", "later/sandbox.json"];
  await run(`mkdir later; echo ran > ran; ${missing.map((file) => `echo '{}' > ${file}`).join("; ")}`);
  expect(existsSync(join(slashHome, "ran"))).toBe(true);
  expect(missing.filter((file) => existsSync(join(slashHome, file)))).toEqual([]);
});

const gitIn = (folder: string, ...args: string[]) => {
  const who = ["-c", "user.name=Test", "-c", "user.email=test@example.com"];
  const done = Bun.spawnSync(["git", ...who, ...args], { cwd: folder });
  if (done.exitCode !== 0) throw new Error(done.stderr.toString());
  return done.stdout.toString().trim();
};

test.skipIf(!canSandbox)("on Linux, git does not commit, add or stash over a tracked hidden file", async () => {
  await using at = await folderIn(tmpdir());
  const [project, slashHome] = [join(at.root, "project"), join(at.root, "slash")];
  await Bun.write(join(project, "private/token"), "made-up-token\n");
  await Bun.write(join(project, "open"), "one\n");
  gitIn(project, "init", "--quiet");
  gitIn(project, "add", "--all");
  gitIn(project, "commit", "--quiet", "-m", "start");
  await rulesIn(slashHome, { hide: [join(project, "private")] });
  const run = await running(project, slashHome, { platform: "linux" });
  for (const line of [
    "git commit -am x",
    "echo; git add -A",
    "git -C . stash",
    `cd ${at.root} && git -C project add .`,
  ]) {
    const said = await run(line);
    expect(said).toContain("did not run");
    expect(said).toContain("files that git tracks");
  }
  const hide = [{ value: join(project, "private"), written: "private", file: "sandbox.json" }];
  const hidden = hiddenPlaces({ hide, slashHome, project });
  expect(await recordsHidden("git status; git log", project, hidden)).toBeUndefined();
  gitIn(project, "update-index", "--skip-worktree", "private/token");
  expect(await recordsHidden("git commit -am x", project, hidden)).toBeUndefined();
  expect(gitIn(project, "rev-list", "--count", "HEAD")).toBe("1");
});

test.skipIf(!canSandbox)("in an added folder, what runs later stays shut in the modules of a repository", async () => {
  await using at = await folderIn(process.platform === "darwin" ? "/Users/Shared" : homedir());
  const [project, slashHome] = [join(at.root, "project"), join(at.root, "slash")];
  const added = join(at.root, "added");
  const modules = [join(added, "repo/.git/modules/lib"), join(project, ".git/modules/lib")];
  for (const module of modules) await Bun.write(join(module, "hooks/keep"), "");
  for (const module of modules) await Bun.write(join(module, "config"), "old\n");
  await rulesIn(slashHome, { write: [added] });
  const run = await running(project, slashHome);
  for (const module of modules) {
    await run(`echo x > ${module}/hooks/pre-commit; echo new > ${module}/config`);
    expect(existsSync(join(module, "hooks/pre-commit"))).toBe(false);
    expect(await readFile(join(module, "config"), "utf8")).toBe("old\n");
  }
});
