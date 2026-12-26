import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { chmod, mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { finished } from "~test/support/project.ts";

const script = join(import.meta.dir, "..", "..", "install.sh");
const isMusl = process.platform === "linux" && Bun.spawnSync(["ldd", "--version"]).stderr.toString().includes("musl");
const ARCHIVE = `slash-${process.platform}-${process.arch}${isMusl ? "-musl" : ""}.tar.gz`;

let root: string;
let home: string;
beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), "pi-install-")));
  home = join(root, "home");
  await mkdir(home);
  await release('#!/bin/sh\nfor word in "$@"; do echo "<$word>"; done\n');
  await list("v0.1.0");
});
afterEach(() => rm(root, { recursive: true, force: true }));

async function release(program: string, version = "v0.1.0") {
  const folder = join(root, version);
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, "slash"), program);
  await chmod(join(folder, "slash"), 0o755);
  await Bun.$`tar -czf ${ARCHIVE} slash && shasum -a 256 ${ARCHIVE} > ${`${ARCHIVE}.sha256`}`.cwd(folder).quiet();
}

const isMac = process.platform === "darwin";
const NEW_TERMINAL = isMac ? "-lc" : "-ic";

const list = (...versions: string[]) =>
  writeFile(join(root, "releases"), JSON.stringify(versions.map((tag_name) => ({ tag_name, draft: false }))));

const environment = (shell: string) => ({ HOME: home, SHELL: shell, PATH: "/usr/bin:/bin" });

function install(shell: string, chosen: Record<string, string> = {}) {
  const env = {
    ...chosen,
    ...environment(shell),
    SLASH_DOWNLOAD_URL: `file://${root}`,
    SLASH_RELEASES_URL: `file://${root}/releases`,
  };
  return finished(Bun.spawn(["/bin/sh", script], { env, stdin: "ignore", stdout: "pipe", stderr: "pipe" }));
}

function typed(command: string[], shell: string) {
  return finished(Bun.spawn(command, { cwd: root, env: environment(shell), stdout: "pipe", stderr: "pipe" }));
}

const inHome = (...path: string[]) => join(home, ...path);
const read = (...path: string[]) => readFile(inHome(...path), "utf8");

test("in zsh a new shell runs slash for / and leaves patterns alone", async () => {
  expect((await install("/bin/zsh")).exitCode).toBe(0);
  const { stdout } = await typed(["/bin/zsh", "-ic", "eval '/ what is *'"], "/bin/zsh");
  expect(stdout).toBe("<what>\n<is>\n<*>\n");
});

test("in bash a new terminal runs slash for /", async () => {
  expect((await install("/bin/bash")).exitCode).toBe(0);
  const { stdout } = await typed(["/bin/bash", NEW_TERMINAL, "/ hello 'two words'"], "/bin/bash");
  expect(stdout).toBe("<hello>\n<two words>\n");
});

test.skipIf(!isMac)("in bash the present .profile is used, so that it stays in effect", async () => {
  await writeFile(inHome(".profile"), "export KEPT=yes");
  await install("/bin/bash");
  const { stdout } = await typed(["/bin/bash", "-lc", "/ $KEPT"], "/bin/bash");
  expect(stdout).toBe("<yes>\n");
});

test("fish replaces a typed / with slash", async () => {
  await install("/opt/homebrew/bin/fish");
  expect(await read(".config", "fish", "conf.d", "slash.fish")).toBe(
    `fish_add_path "${inHome(".local", "bin")}"\nabbr -a -- / slash\n`,
  );
});

test("an old alias is replaced in its place, and the old file is kept", async () => {
  const old = "export A=1\nalias /='noglob pi-durable'\nexport B=2";
  await writeFile(inHome(".zshrc"), old);
  await install("/bin/zsh");
  expect(await read(".zshrc")).toStartWith("export A=1\nalias /='noglob slash'\nexport B=2\n");
  expect(await read(".zshrc.before-slash")).toContain("noglob pi-durable");
});

test("a second install changes no shell file", async () => {
  await install("/bin/zsh");
  const first = await read(".zshrc");
  await install("/bin/zsh");
  expect(await read(".zshrc")).toBe(first);
});

test("AGENTS.md is written once, and a changed one stays", async () => {
  await install("/bin/zsh");
  expect(await read(".slash", "AGENTS.md")).toContain("# How to work with me");
  await writeFile(inHome(".slash", "AGENTS.md"), "mine");
  await install("/bin/zsh");
  expect(await read(".slash", "AGENTS.md")).toBe("mine");
});

test("a link for AGENTS.md stays, also when its target is missing", async () => {
  await mkdir(inHome(".slash"));
  await symlink(inHome("elsewhere.md"), inHome(".slash", "AGENTS.md"));
  expect((await install("/bin/zsh")).exitCode).toBe(0);
  expect(await Bun.file(inHome("elsewhere.md")).exists()).toBe(false);
});

test("a damaged download and a program that does not start leave everything as it was", async () => {
  await writeFile(join(root, "v0.1.0", `${ARCHIVE}.sha256`), `${"0".repeat(64)}  ${ARCHIVE}\n`);
  expect((await install("/bin/zsh")).stderr).toContain("the download is damaged");
  await release("#!/bin/sh\nexit 1\n");
  expect((await install("/bin/zsh")).stderr).toContain("does not start");
  expect(await Bun.$`ls -A ${home}`.text()).toBe("");
});

test.each([
  [["v0.2.0-rc.1", "v0.1.0", "v0.1.0-rc.1"], {}, "v0.1.0"],
  [["v0.1.0-rc.2", "v0.1.0-rc.1"], {}, "v0.1.0-rc.2"],
  [["v0.2.0-rc.1", "v0.1.0"], { PRERELEASE: "true" }, "v0.2.0-rc.1"],
  [["v0.2.0", "v0.2.0-rc.1"], { PRERELEASE: "true" }, "v0.2.0"],
  [["v0.2.0", "v0.1.0"], { SLASH_VERSION: "v0.1.0" }, "v0.1.0"],
])("of %p with %p it takes %s", async (versions, chosen, taken) => {
  await list(...versions);
  await release("#!/bin/sh\nexit 0\n", taken);
  expect((await install("/bin/zsh", chosen)).stdout).toContain(`Downloading slash ${taken}\n`);
});

test("without any release it says so and changes nothing", async () => {
  await list();
  expect((await install("/bin/zsh")).stderr).toContain("there is no release yet");
  expect(await Bun.$`ls -A ${home}`.text()).toBe("");
});

test("an unknown shell gets the program and a hint", async () => {
  const { exitCode, stdout } = await install("/bin/tcsh");
  expect(exitCode).toBe(0);
  expect(stdout).toContain("I do not know the shell 'tcsh'");
});

async function onLinux(fakes: Record<string, string>) {
  const bin = join(root, "bin");
  await mkdir(bin);
  const all = { uname: "case $1 in -s) echo Linux ;; *) echo x86_64 ;; esac", ...fakes };
  for (const [name, body] of Object.entries(all)) {
    await writeFile(join(bin, name), `#!/bin/sh\n${body}\n`);
    await chmod(join(bin, name), 0o755);
  }
  const env = {
    ...environment("/bin/sh"),
    PATH: `${bin}:/usr/bin:/bin`,
    SLASH_VERSION: "v0.0.0",
    SLASH_DOWNLOAD_URL: `file://${root}`,
  };
  return finished(Bun.spawn(["/bin/sh", script], { env, stdin: "ignore", stdout: "pipe", stderr: "pipe" }));
}

const GLIBC = 'echo "ldd (Debian GLIBC 2.36-9) 2.36"';
const MUSL = 'echo "musl libc (x86_64)" >&2; exit 1';

test("with glibc it takes the glibc program, also when a musl package is there", async () => {
  expect((await onLinux({ ldd: GLIBC })).stderr).toContain("/v0.0.0/slash-linux-x64.tar.gz");
});

test("with musl it takes the musl program", async () => {
  expect((await onLinux({ ldd: MUSL, ls: "exit 0" })).stderr).toContain("/v0.0.0/slash-linux-x64-musl.tar.gz");
});

test("with musl and apk it names the apk command for what is missing", async () => {
  const { stderr } = await onLinux({ ldd: MUSL, ls: "exit 1", apk: "exit 0" });
  expect(stderr).toContain("Run: apk add libstdc++");
});

test("with musl and no apk it names the packages only", async () => {
  const { stderr } = await onLinux({ ldd: MUSL, ls: "exit 1" });
  expect(stderr).toContain("Install: libstdc++");
  expect(stderr).not.toContain("apk");
});

test.skipIf(!existsSync("/etc/alpine-release"))("on Alpine without ldd it still takes the musl program", async () => {
  const bin = join(root, "bin");
  await mkdir(bin);
  for (const tool of ["uname", "mktemp", "rm", "ls", "curl", "bash"]) await symlink(Bun.which(tool)!, join(bin, tool));
  const env = { ...environment("/bin/sh"), PATH: bin, SLASH_VERSION: "v0.0.0", SLASH_DOWNLOAD_URL: `file://${root}` };
  const { stderr } = await finished(Bun.spawn(["/bin/sh", script], { env, stdout: "pipe", stderr: "pipe" }));
  expect(stderr).toMatch(/\/v0\.0\.0\/slash-linux-\w+-musl\.tar\.gz/);
});
