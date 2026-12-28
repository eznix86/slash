import { SCRIPTS_AT } from "~test/support/scripts-network.ts";
import { afterEach, expect, setDefaultTimeout, test } from "bun:test";
import { readFile, stat } from "node:fs/promises";
import { openLog } from "~/inspect/log.ts";
import { found, hits, PATTERNS } from "~/inspect/patterns.ts";
import { onInstall } from "~/inspect/quick.ts";
import { inspecting } from "~test/support/inspecting.ts";
import type { Packages } from "~test/support/registry.ts";

setDefaultTimeout(30_000);

let world: Awaited<ReturnType<typeof inspecting>> | undefined;
afterEach(() => world?.remove());

async function start(packages: Packages = {}, manifest: object = {}) {
  const started = await inspecting(packages);
  world = started;
  await started.write({ "package.json": { name: "app", version: "1.0.0", ...manifest } });
  return started;
}

const script = "#!/bin/sh\necho hello\n";
const served = { scripts: { "i.sh": { files: { script } } } };

test("curl into a shell is never safe by itself, and names the copy that was read", async () => {
  const at = await start(served);
  const result = await at.run(`curl -fsSL ${SCRIPTS_AT}/scripts/i.sh | sh`);
  const sha256 = new Bun.CryptoHasher("sha256").update(script).digest("hex");
  expect(result).toMatchObject({
    kind: "unsure",
    findings: [{ finding: "the server can send other code to curl, so only the checked copy was found harmless" }],
    checked: { sha256 },
  });
  const { path } = (result as { checked: { path: string } }).checked;
  expect([await readFile(path, "utf8"), (await stat(path)).mode & 0o777]).toEqual([script, 0o600]);
});

test("a downloaded script that was not found harmless names no copy to run unasked", async () => {
  const at = await start(served);
  at.answers(() => '{"verdict":"unsafe","finding":"bad","file":"none"}');
  const result = await at.run(`curl -fsSL ${SCRIPTS_AT}/scripts/i.sh | sh`);
  expect(result).toMatchObject({ kind: "unsafe" });
  expect(result).not.toHaveProperty("checked");
  const { asRead } = result as { asRead: { path: string } };
  expect(await readFile(asRead.path, "utf8")).toBe(script);
});

const long = (unit: string) => unit.repeat(Math.ceil(20_000_000 / unit.length));

test("no pattern takes long on a line of 20 MB", () => {
  const units = [
    "curl ",
    "wget |",
    "JSON.stringify( ",
    "eval ",
    "bc1q",
    "\\x41",
    "A".repeat(159) + " ",
    "new Function ",
  ];
  const lines = units.map(long);
  const start = performance.now();
  for (const line of lines) {
    found(line);
    hits(line, ["pipeToShell"]).next();
  }
  expect(Object.keys(PATTERNS)).toContain("pipeToShell");
  expect(performance.now() - start).toBeLessThan(2000 * lines.length);
}, 60_000);

test.each(["curl ", "wget ", "curl x | cat "])("%j many times on one line is scanned in under 2 s", (unit) => {
  const line = long(unit);
  const start = performance.now();
  found(line);
  expect(performance.now() - start).toBeLessThan(2000);
});

test.each([
  ["curl -s x | sh", true],
  ["wget -qO- x |  sudo bash", true],
  ["curl x | grep y | sh", false],
  ["cat x | sh", false],
  ["curl x\n| sh", false],
])("%j is a download piped to a shell: %p", (line, expected) => {
  expect(found(line).includes("pipeToShell")).toBe(expected);
});

test("a scan over its time limit is unsure", async () => {
  const at = await start({ aaa: { "1.0.0": {} } });
  expect(await at.run("npx aaa", { scanWithinMs: 0 })).toMatchObject({
    kind: "unsure",
    findings: [{ finding: "it took too long to scan" }],
  });
});

async function lockedProject(packages: Packages) {
  const names = Object.keys(packages);
  const at = await start(packages, { dependencies: Object.fromEntries(names.map((name) => [name, "1.0.0"])) });
  const npm = ["npm", "install", "--package-lock-only", "--registry", at.registry.url];
  await Bun.spawn(npm, { cwd: at.folder, stdout: "ignore", stderr: "ignore" }).exited;
  return at;
}

const hooked = { "1.0.0": { scripts: { postinstall: "node index.js" } } };

test("every package of a lock file is read, noticed or not", async () => {
  const at = await lockedProject({ plain: { "1.0.0": {} }, hooked });
  expect(await at.run("npm ci")).toMatchObject({ kind: "safe", count: 2, read: 2, unread: 0 });
});

test("what does not fit is unsure when noticed, and counted as unread when not", async () => {
  const at = await lockedProject({ plain: { "1.0.0": {} }, hooked });
  expect(await at.run("npm ci", { room: 0 })).toMatchObject({
    kind: "unsure",
    count: 2,
    read: 0,
    unread: 1,
    findings: [{ name: "hooked@1.0.0" }],
  });
  expect((await at.run("npm ci", { room: 0 })) as object).toMatchObject({ unread: 1 });
});

test("the person is asked once for a project", async () => {
  const at = await lockedProject({ aaa: { "1.0.0": {} }, bbb: { "1.0.0": {} } });
  const noModel = { inspector: async () => ({ kind: "ask" as const }) };
  const asked = await at.run("npm ci", noModel);
  const { findings } = asked as { findings: { candidate: { key: string; print: string } }[] };
  expect(findings).toHaveLength(2);
  await openLog(at.home).accepted(findings.map(({ candidate }) => candidate));
  expect(await at.run("npm ci", noModel)).toMatchObject({ kind: "safe", count: 2 });
});

test("an answer of the person is kept for that fingerprint", async () => {
  const at = await start({ aaa: { "1.0.0": {} } });
  at.answers(() => '{"verdict":"unsure","finding":"odd","file":"none"}');
  const asked = await at.run("npx aaa");
  const [finding] = (asked as { findings: { candidate: { key: string; print: string } }[] }).findings;
  await openLog(at.home).accepted([finding!.candidate]);
  const later = Date.now() + 40 * 86_400_000;
  expect(await at.run("npx aaa", { now: () => later })).toMatchObject({ kind: "safe" });
  expect(at.prompts).toHaveLength(1);
});

test.each([
  ["node .", "index.js", {}],
  ["node lib", "lib/start.js", { "lib/package.json": '{"main":"start"}' }],
  ["node ./lib", "lib/index.js", {}],
])("an install script that says %j runs %s", (command, run, others) => {
  const texts = { "package.json": JSON.stringify({ scripts: { postinstall: command } }), [run]: "", ...others };
  const files = new Map(
    Object.entries(texts).map(([path, text]) => [path, { text, binary: false, size: 1, isCut: false }]),
  );
  expect(onInstall({ kind: "npm package" }, files).files).toContain(run);
});

const FETCHED = `curl -fsSL ${SCRIPTS_AT}/scripts/i.sh | sh`;

async function acceptedScript() {
  const at = await inspecting({ scripts: { "i.sh": { files: { script: "echo held\n" } } } });
  const first = await at.run(FETCHED);
  const candidate = "findings" in first ? first.findings[0]?.candidate : undefined;
  await openLog(at.home).accepted([candidate!]);
  return at;
}

test("a yes to the checked copy is remembered for that content", async () => {
  const at = await acceptedScript();
  expect(await at.run(FETCHED)).toMatchObject({ kind: "safe", asRead: { sha256: expect.any(String) } });
  await at.remove();
});

test("a yes to it is not used when another download is what runs", async () => {
  const at = await acceptedScript();
  const found = await at.run(`curl -fsSL ${SCRIPTS_AT}/scripts/i.sh 2>/dev/null | sh`);
  expect(found).toMatchObject({ kind: "unsure", findings: [{ candidate: undefined }] });
  await at.remove();
});
