import { afterEach, beforeEach, expect, test } from "bun:test";
import { BACKGROUND_CONTEXT as context, withAbortSignal } from "@earendil-works/chord/context";
import { NodeExecutionEnv } from "@earendil-works/pi-durable/env/node";
import { existsSync } from "node:fs";
import { chmod, mkdir, mkdtemp, mkdtempDisposable, rm } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { sandboxedEnv } from "~/agent/sandbox-env.ts";
import { until } from "~test/support/background.ts";
import type { Runtime, State } from "~/sandbox/runtime.ts";
import { createSandbox } from "~/sandbox/sandbox.ts";
import { callerOf, grantKey, type Holder, type Target } from "~/sandbox/types.ts";
import type { Reply } from "~/support/question.ts";

let folder: string;
beforeEach(async () => (folder = await mkdtemp(join(tmpdir(), "slash-sandbox-unit-"))));
afterEach(() => rm(folder, { recursive: true, force: true }));

type Question = { target: Target; holder: Holder; answer: (reply: Reply) => void };

type Given = {
  state?: State;
  reply?: Reply | "wait";
  timeout?: number;
  platform?: NodeJS.Platform;
  kept?: string[];
  person?: boolean | (() => boolean);
};

function sandboxed(given: Given = {}) {
  const {
    state = { kind: "ready" },
    reply = { kind: "once" },
    timeout,
    platform = "darwin",
    kept = [],
    person = true,
  } = given;
  const asked: Target[] = [];
  const noted: string[] = [];
  const blocks: object[] = [];
  const questions: Question[] = [];
  const confined: Parameters<Runtime["wrap"]>[1][] = [];
  const warned: string[] = [];
  const answers: boolean[] = [];
  let mayReach: (host: string) => Promise<boolean> = async () => false;
  const runtime: Runtime = {
    async start(reach) {
      mayReach = reach;
      return state;
    },
    async wrap(line, filesystem) {
      confined.push(filesystem);
      return { line, finish: async () => [] };
    },
    stop: async () => {},
  };
  const sandbox = createSandbox({
    runtime,
    project: folder,
    slashHome: join(folder, "slash"),
    ruleFiles: [join(folder, "all.json"), join(folder, "one.json")],
    person: typeof person === "function" ? person : () => person,
    platform,
    isOn: async () => true,
    granted: async () => kept,
    ask: async (target, holder, asking, ended) => {
      asked.push(target);
      if (asked.length > 20) throw new Error("asked without end");
      if (asking.abortSignal?.aborted) return { kind: "dismissed" };
      const { promise, resolve } = Promise.withResolvers<Reply>();
      questions.push({ target, holder, answer: resolve });
      ended.addEventListener("abort", () => resolve({ kind: "dismissed" }), { once: true });
      if (reply !== "wait") resolve(reply);
      const given = await promise;
      if (given.kind === "everywhere") kept.push(grantKey(target));
      return given;
    },
    warn: (message) => warned.push(message),
    async noteBlocked(block) {
      const { kind, place } = block;
      blocks.push(block);
      const isNew = !noted.includes(`${kind} ${place}`);
      noted.push(`${kind} ${place}`);
      return isNew;
    },
  });
  const env = new NodeExecutionEnv({ cwd: folder });
  const argv = (wrapped: string) => ["/bin/bash", "-c", `${wrapped}`];
  function start(line: string, caller = callerOf(1), during = context) {
    let output = "";
    const spill = { afterBytes: 64, afterLines: 4 };
    const options = { timeout, spill, onOutput: (text: string) => void (output += text) };
    const ran = sandboxedEnv(sandbox, env, caller, argv).exec(line, options, during);
    return ran.then((result) => ({ result, output }));
  }
  const run = (line: string, during?: () => Promise<boolean[]>) => {
    const ran = start(line);
    void during?.().then((seen) => answers.push(...seen));
    return ran.then(({ output }) => output);
  };
  const question = (at = 0) => until(() => questions[at]);
  const rules = (stored: object | string, name = "all") =>
    Bun.write(join(folder, `${name}.json`), typeof stored === "string" ? stored : JSON.stringify(stored));
  const reach = (host: string) => mayReach(host);
  return { run, start, rules, asked, noted, blocks, question, confined, warned, answers, reach, sandbox };
}

const BLOCKED = "echo ran; echo '/srv/a/out: Read-only file system' >&2; exit 1";
const waitFor = (file: string) => `while [ ! -e ${file} ]; do sleep 0.02; done`;

test("on a computer that cannot sandbox, it says so once and runs the command as it is", async () => {
  const { run, warned } = sandboxed({ state: { kind: "missing", say: "bwrap is not installed" } });
  expect(await run("echo one")).toBe("one\n");
  expect(await run("echo two")).toBe("two\n");
  expect(warned).toEqual(["bwrap is not installed"]);
});

test("a site is asked about once for a command, however often the command connects", async () => {
  const { run, asked, answers, reach } = sandboxed();
  await run("sleep 0.5", async () => {
    await Bun.sleep(100);
    const together = await Promise.all([reach("example.org"), reach("example.org")]);
    return [...together, await reach("example.org")];
  });
  expect(answers).toEqual([true, true, true]);
  expect(asked).toEqual([{ kind: "site", value: "example.org" }]);
});

test("a site that was kept is reached without a question", async () => {
  const { run, asked, answers, reach } = sandboxed({ kept: [grantKey({ kind: "site", value: "example.org" })] });
  await run("sleep 0.5", async () => (await Bun.sleep(100), [await reach("example.org")]));
  expect(answers).toEqual([true]);
  expect(asked).toEqual([]);
});

test("a connection that no running command made is refused without a question", async () => {
  const { run, asked, reach } = sandboxed();
  await run("true");
  expect(await reach("example.org")).toBe(false);
  expect(asked).toEqual([]);
});

test("a refused write is not run again, and the agent is told why", async () => {
  const { run } = sandboxed({ reply: { kind: "refused", reason: "keep out" } });
  const output = await run("echo ran; echo '/srv/a/out: Read-only file system' >&2; exit 1");
  expect(output.match(/^ran$/gm)).toHaveLength(1);
  expect(output).toContain("The user did not allow it: keep out");
});

test("a yes covers the file that the question names, and never its folder", async () => {
  const { run, asked, confined } = sandboxed();
  await run(BLOCKED);
  expect(asked).toEqual([{ kind: "write", value: "/srv/a/out" }]);
  expect(confined.at(-1)!.allowWrite).toContain("/srv/a/out");
  expect(confined.at(-1)!.allowWrite).not.toContain("/srv/a");
  expect(confined.at(-1)!.allowRead).not.toContain("/srv/a/out");
});

test("a command is run four times at most, and the last block is not asked about", async () => {
  const { run, asked } = sandboxed();
  const output = await run(
    "echo x >> count; echo \"/srv/a/$(wc -l < count | tr -d ' '): Read-only file system\" >&2; exit 1",
  );
  expect(asked).toHaveLength(3);
  expect(output).toContain("The command ran 4 times, so it is not asked again");
});

test("a site question stays while an older command runs, and a yes counts for both", async () => {
  const { start, question, asked, reach } = sandboxed({ reply: "wait" });
  const older = start(waitFor("older"), callerOf(1));
  await Bun.sleep(100);
  const newer = start(waitFor("newer"), callerOf(2));
  await Bun.sleep(100);
  const answer = reach("example.org");
  expect((await question(0)).holder.task).toBe(2);
  await Bun.write(join(folder, "newer"), "");
  await newer;
  expect((await question(1)).holder.task).toBe(1);
  (await question(1)).answer({ kind: "once" });
  expect(await answer).toBe(true);
  expect(await reach("example.org")).toBe(true);
  expect(asked).toEqual([
    { kind: "site", value: "example.org", isShared: true },
    { kind: "site", value: "example.org" },
  ]);
  await Bun.write(join(folder, "older"), "");
  await older;
});

test("a question of a command that moves to the background is asked again by its job", async () => {
  const { start, question } = sandboxed({ reply: "wait" });
  const caller = callerOf(1);
  const ran = start(BLOCKED, caller);
  expect((await question(0)).holder).toMatchObject({ task: 1 });
  caller.moveTo(9, "a background command");
  const again = await question(1);
  expect(again.holder).toMatchObject({ task: 9, by: "a background command" });
  again.answer({ kind: "refused" });
  expect((await ran).output).toContain("The user did not allow it");
});

test("a question that waits its turn is not asked when an earlier yes already covers it", async () => {
  const { start, question, asked } = sandboxed({ reply: "wait" });
  const both = [start(BLOCKED, callerOf(1)), start(BLOCKED, callerOf(2))];
  (await question(0)).answer({ kind: "everywhere" });
  await Promise.all(both);
  expect(asked).toHaveLength(1);
});

test("the time limit of a command does not count the time that a question waits", async () => {
  const { start, question, reach } = sandboxed({ reply: "wait", timeout: 0.5 });
  const ran = start("sleep 1.2 & while [ ! -e answered ]; do sleep 0.02; done; kill $!; echo done");
  await Bun.sleep(100);
  const answer = reach("example.org");
  const held = await question();
  await Bun.sleep(900);
  held.answer({ kind: "once" });
  await answer;
  await Bun.write(join(folder, "answered"), "");
  expect((await ran).result).toMatchObject({ ok: true, value: { exitCode: 0 } });
});

test("a command that runs too long ends as a time out", async () => {
  const { start } = sandboxed({ timeout: 0.3 });
  expect((await start("sleep 5")).result).toMatchObject({ ok: false, error: { code: "timeout" } });
});

const refusedAt = (path: string) => `echo '${path}: Read-only file system' >&2; exit 1`;
const OUTSIDE = process.platform === "darwin" ? "/Users/Shared" : homedir();
const outside = () => mkdtempDisposable(join(OUTSIDE, "slash-sandbox-test-"));

test("esc on a question about a file ends the command, and the next one can ask", async () => {
  const { start, question, asked } = sandboxed({ reply: "wait" });
  const escape = new AbortController();
  const ran = start(BLOCKED, callerOf(1), withAbortSignal(escape.signal, context));
  const first = await question(0);
  escape.abort();
  first.answer({ kind: "dismissed" });
  await ran;
  expect(asked).toHaveLength(1);
  const next = start(BLOCKED, callerOf(2));
  (await question(1)).answer({ kind: "refused" });
  expect((await next).output).toContain("The user did not allow it");
});

test("a lock file is never made before the command, so it is not asked about on Linux", async () => {
  await using place = await outside();
  const lock = join(place.path, "index.lock");
  const { run, asked } = sandboxed({ platform: "linux" });
  await run(refusedAt(lock));
  expect(asked).toEqual([]);
  expect(existsSync(lock)).toBe(false);
});

test("on Linux, a file that was made for a yes and then not used is removed", async () => {
  await using place = await outside();
  const path = join(place.path, "sedA1b2c3");
  const { run, asked } = sandboxed({ platform: "linux" });
  await run(refusedAt(path));
  expect(asked).toHaveLength(1);
  expect(existsSync(path)).toBe(false);
});

test("on Linux, a file and a folder that the command used after a yes stay", async () => {
  await using place = await outside();
  const [file, made] = [join(place.path, "empty"), join(place.path, "made")];
  const { run } = sandboxed({ platform: "linux" });
  await run(`if [ -e ${file} ]; then : > ${file}; else ${refusedAt(file)}; fi`);
  await run(`[ -d ${made} ] || { echo "mkdir: cannot create directory '${made}': Read-only file system"; exit 1; }`);
  expect([existsSync(file), existsSync(made)]).toEqual([true, true]);
});

test("on Linux, a yes for a place that cannot be made keeps the result of the command", async () => {
  await using place = await outside();
  const shut = join(place.path, "shut");
  await mkdir(shut);
  await chmod(shut, 0o500);
  const { start } = sandboxed({ platform: "linux" });
  const { result, output } = await start(refusedAt(join(shut, "new")));
  await chmod(shut, 0o700);
  expect(result).toMatchObject({ ok: true, value: { exitCode: 1 } });
  expect(output).toContain("new is blocked. It cannot be made");
});

test("a question about a folder says that it is the whole folder", async () => {
  await using place = await outside();
  const { run, asked } = sandboxed({ reply: { kind: "refused" } });
  await run(refusedAt(place.path));
  expect(asked).toEqual([{ kind: "write", value: place.path, isFolder: true }]);
});

test("a held connection stops the time limit only of the commands that were running", async () => {
  const { start, question, reach } = sandboxed({ reply: "wait", timeout: 0.5 });
  const waiting = start("while [ ! -e answered ]; do sleep 0.02; done", callerOf(1));
  await Bun.sleep(100);
  const answer = reach("example.org");
  const held = await question();
  const later = await start("sleep 3", callerOf(2));
  expect(later.result).toMatchObject({ ok: false, error: { code: "timeout" } });
  held.answer({ kind: "once" });
  await answer;
  await Bun.write(join(folder, "answered"), "");
  expect((await waiting).result).toMatchObject({ ok: true });
});

test("a command that ran too long still says where all its output is", async () => {
  const { start } = sandboxed({ timeout: 0.5 });
  const { result } = await start("seq 1 500; sleep 5");
  expect(result).toMatchObject({ ok: false, error: { code: "timeout", spillPath: expect.any(String) } });
});

const during =
  (reach: (host: string) => Promise<boolean>, ...hosts: string[]) =>
  async () => {
    await Bun.sleep(100);
    return Promise.all(hosts.map(reach));
  };

test("a denied site stays blocked after an earlier g, and the agent is told the rule once", async () => {
  const { run, rules, asked, answers, reach } = sandboxed({
    kept: [grantKey({ kind: "site", value: "a.example.com" })],
  });
  await rules({ sites: { allow: ["a.example.com"] } });
  await rules({ sites: { deny: ["*.example.com"] } }, "one");
  const output = await run("echo ran; sleep 0.5; exit 1", during(reach, "a.example.com", "a.example.com"));
  expect(answers).toEqual([false, false]);
  expect(asked).toEqual([]);
  expect(output.match(/^ran$/gm)).toHaveLength(1);
  const note = `[sandbox: no connection to a.example.com: "*.example.com" in sites.deny of ${join(folder, "one.json")}]`;
  expect(output.split(note)).toHaveLength(2);
});

test("an allowed site is reached without a question, also when nobody can answer", async () => {
  const { run, rules, asked, answers, reach } = sandboxed({ person: false });
  await rules({ sites: { allow: ["*.example.com"] } });
  await run("sleep 0.5", during(reach, "api.example.com", "example.net"));
  expect(answers).toEqual([true, false]);
  expect(asked).toEqual([]);
});

test("a change of the file counts for the next command, not for the one that runs", async () => {
  const { start, rules, reach } = sandboxed({ person: false });
  await rules({ sites: { allow: ["example.org"] } });
  const older = start(waitFor("older"));
  await Bun.sleep(100);
  await rules({ sites: { deny: ["example.org"] } });
  expect(await reach("example.org")).toBe(true);
  await Bun.write(join(folder, "older"), "");
  await older;
  const newer = start(waitFor("newer"));
  await Bun.sleep(100);
  expect(await reach("example.org")).toBe(false);
  await Bun.write(join(folder, "newer"), "");
  await newer;
});

test("with a damaged file a command does not run, and the error names the file and the entry", async () => {
  const { start, rules } = sandboxed();
  await rules({ files: { hide: ["secret"] } }, "one");
  const { result } = await start("touch ran");
  expect(existsSync(join(folder, "ran"))).toBe(false);
  expect(result).toMatchObject({ ok: false });
  expect(!result.ok && result.error.message).toContain(`${join(folder, "one.json")}: files.hide has "secret"`);
});

test("a hidden file is not asked about, not after an earlier g either", async () => {
  const path = "/srv/kept/secret";
  const { run, rules, asked, confined } = sandboxed({ kept: [grantKey({ kind: "write", value: path })] });
  await rules({ files: { hide: ["/srv/kept"], write: ["/srv/kept/sub"] } });
  const output = await run(`echo ran; echo 'cat: ${path}: Permission denied' >&2; exit 1`);
  expect(asked).toEqual([]);
  expect(output.match(/^ran$/gm)).toHaveLength(1);
  expect(output).toContain(`[sandbox: reading ${path} is blocked: "/srv/kept" in files.hide of`);
  expect(confined[0]!.allowWrite).not.toContain(path);
  expect(confined[0]!.allowWrite).not.toContain("/srv/kept/sub");
});

test("a write entry that the sandbox keeps shut is warned about once", async () => {
  const { run, rules, warned, confined } = sandboxed();
  const own = join(folder, "slash");
  await rules({ files: { write: [own, join(homedir(), ".ssh"), join(homedir(), ".zshrc"), "/"] } });
  await run("true");
  await run("true");
  expect(warned).toHaveLength(4);
  expect(warned[0]).toContain(`${JSON.stringify(own)} in files.write of`);
  expect(confined[0]!.allowWrite).not.toContain("/");
  expect(confined[0]!.allowWrite).not.toContain(join(homedir(), ".ssh"));
});

test("a denied connection is noted on every command that runs", async () => {
  const { start, rules, reach } = sandboxed();
  await rules({ sites: { deny: ["example.org"] } });
  const both = [start(waitFor("go"), callerOf(1)), start(waitFor("go"), callerOf(2))];
  await Bun.sleep(100);
  expect(await reach("example.org")).toBe(false);
  await Bun.write(join(folder, "go"), "");
  for (const { output } of await Promise.all(both)) expect(output).toContain("no connection to example.org");
});

const TOLD = "It is noted for the user. Do not try again. Go on with the rest and name it in your answer]";

test("when nobody is there, a block is noted each time and the agent is told once", async () => {
  const { run, noted, asked, reach, sandbox } = sandboxed({ person: false });
  const line = `sleep 0.5; ${BLOCKED}`;
  const first = await run(line, during(reach, "a.test", "a.test"));
  const second = await run(line, during(reach, "a.test"));
  expect(first).toContain(`[sandbox: no connection to a.test. ${TOLD}`);
  expect(first).toContain(`[sandbox: writing /srv/a/out is not allowed. ${TOLD}`);
  expect(second).not.toContain("[sandbox:");
  expect(noted.toSorted()).toEqual(["connect a.test", "connect a.test", "write /srv/a/out", "write /srv/a/out"]);
  expect(sandbox.blockedCount()).toBe(2);
  expect(asked).toEqual([]);
});

test.each([
  [{ kind: "refused" }, ["write /srv/a/out"]],
  [{ kind: "once" }, []],
  [{ kind: "dismissed" }, []],
] satisfies [Reply, string[]][])("the answer %p notes %p", async (reply, expected) => {
  const { run, noted } = sandboxed({ reply });
  await run(BLOCKED);
  expect(noted).toEqual(expected);
});

test("a no to a site notes it, and a site that the user denied is not noted", async () => {
  const { run, rules, noted, reach } = sandboxed({ reply: { kind: "refused" } });
  await rules({ sites: { deny: ["b.test"] } });
  await run("sleep 0.5", during(reach, "a.test", "b.test"));
  expect(noted).toEqual(["connect a.test"]);
});

test("whether a person is there is decided at the moment of each block", async () => {
  let isThere = false;
  const { run, asked, noted, reach } = sandboxed({ person: () => isThere, reply: { kind: "once" } });
  const answers: boolean[] = [];
  await run("sleep 0.6", async () => {
    await Bun.sleep(100);
    answers.push(await reach("a.test"));
    isThere = true;
    answers.push(await reach("b.test"));
    return [];
  });
  expect(answers).toEqual([false, true]);
  expect(asked).toMatchObject([{ value: "b.test" }]);
  expect(noted).toEqual(["connect a.test"]);
});

test("a question that is open stays when the person leaves, and a later block is noted at once", async () => {
  let isThere = true;
  const { run, question, noted, reach } = sandboxed({ person: () => isThere, reply: "wait" });
  const answers: boolean[] = [];
  const ran = run("sleep 0.6", async () => {
    await Bun.sleep(100);
    const first = reach("a.test");
    await question();
    isThere = false;
    const again = reach("a.test");
    answers.push(await reach("b.test"));
    (await question()).answer({ kind: "once" });
    answers.push(await first, await again);
    return [];
  });
  await ran;
  expect(answers).toEqual([false, true, true]);
  expect(noted).toEqual(["connect b.test"]);
});

test("a block of a folder is noted as the whole folder", async () => {
  const { run, blocks } = sandboxed({ person: false });
  await run("echo 'mkdir: cannot create directory /srv/made: Read-only file system' >&2; exit 1");
  expect(blocks).toMatchObject([{ place: "/srv/made", isFolder: true, unchecked: true }]);
});

test("with two commands at once, a site is not put on one of them", async () => {
  const { start, blocks, reach } = sandboxed({ person: false });
  const both = [start(waitFor("go"), callerOf(1)), start(waitFor("go"), callerOf(2))];
  await Bun.sleep(150);
  await reach("a.test");
  await Bun.write(join(folder, "go"), "");
  await Promise.all(both);
  expect(blocks).toEqual([{ kind: "connect", place: "a.test", command: "", among: 2 }]);
});
