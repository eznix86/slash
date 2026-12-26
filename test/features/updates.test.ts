import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { chmod, copyFile, mkdir, mkdtemp, readdir, readFile, realpath, rename, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { until } from "~test/support/background.ts";
import { compileLikeTheRelease } from "~test/support/build.ts";
import { createProject } from "~test/support/project.ts";
import { printing, servedReleases } from "~test/support/releases.ts";
import { startInTerminal } from "~test/support/terminal.ts";
import { version } from "~root/package.json";

setDefaultTimeout(30_000);

const OWN_BUILD = "This is your own build of slash, so it does not update itself.";

let built: string;
beforeAll(async () => {
  built = await mkdtemp(join(tmpdir(), "pi-released-"));
  await compileLikeTheRelease(join(import.meta.dir, "..", "support", "released-cli.ts"), join(built, "slash"));
}, 120_000);
afterAll(() => rm(built, { recursive: true, force: true }));

describe("your own build", () => {
  let project: Awaited<ReturnType<typeof createProject>>;
  beforeEach(async () => (project = await createProject()));
  afterEach(() => project.remove());

  test("/ update says that it does not update itself", async () => {
    expect(await project.run("report", ["update"])).toEqual({ stdout: "", stderr: `${OWN_BUILD}\n`, exitCode: 0 });
  });

  test("more words after update are a prompt", async () => {
    expect((await project.run("report", ["update", "the", "readme"])).stdout).toBe(
      "small has seen 1: update the readme\n",
    );
  });

  test("a chat asks for no release", async () => {
    using github = Object.assign(servedReleases(), { [Symbol.dispose]: () => void github.stop() });
    const run = startInTerminal(project, ["-i"], { ...github.env, FAUX_SCRIPT: "chat" });
    await run.shows("Ask anything");
    run.type("/update\r");
    await run.shows(OWN_BUILD);
    run.type("\x04");
    expect(await run.child.exited).toBe(0);
    expect(github.asked).toEqual([]);
    expect(await readdir(project.home)).not.toContain("programs");
  });
});

describe("a released program", () => {
  let bin: string;
  let path: string;
  let project: Awaited<ReturnType<typeof createProject>>;
  let github: ReturnType<typeof servedReleases>;

  beforeEach(async () => {
    bin = await realpath(await mkdtemp(join(tmpdir(), "pi-bin-")));
    path = join(bin, "slash");
    await copyFile(join(built, "slash"), path);
    await chmod(path, 0o755);
    project = await createProject({ command: [path] });
    github = servedReleases();
  });
  afterEach(async () => {
    await project.remove();
    github.stop();
    await chmod(bin, 0o755);
    await rm(bin, { recursive: true, force: true });
  });

  async function run(args: string[]) {
    const child = Bun.spawn([path, ...args], {
      cwd: project.folder,
      env: { ...project.env("report"), ...github.env },
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ]);
    return { stdout, stderr, exitCode };
  }

  const save = (stored: object) => Bun.write(join(project.home, "settings.json"), JSON.stringify(stored));
  const chat = (env: Record<string, string> = {}, args = ["-i"]) =>
    startInTerminal(project, args, { ...github.env, ...env });
  const installedVersion = async () => (await run(["--version"])).stdout.trim();

  const atPrompt = (session: ReturnType<typeof chat>, after: string) =>
    until(() => new RegExp(`${after}[\\s\\S]*Ask anything`).test(session.display()) || undefined);

  async function close(session: ReturnType<typeof chat>) {
    session.type("\x04");
    expect(await session.child.exited).toBe(0);
  }

  test("/ update shows the download and ends with what the next / runs", async () => {
    await github.publish("9.9.9");
    expect(await run(["update"])).toEqual({
      stdout: "",
      stderr: "Downloading slash 9.9.9\nslash 9.9.9 is installed. The next / uses it.\n",
      exitCode: 0,
    });
    expect(await installedVersion()).toBe("9.9.9");
  });

  test("/ update says when this is the newest version, whatever the setting or the day", async () => {
    await save({ updates: "off" });
    await Bun.write(join(project.home, "updates.json"), JSON.stringify({ checkedAt: Date.now() }));
    await github.publish(version);
    expect((await run(["update"])).stderr).toBe(`slash ${version} is the newest version.\n`);
  });

  test("/ update says what went wrong", async () => {
    await github.publish("9.9.9", { sum: "0".repeat(64) });
    const { stderr, exitCode } = await run(["update"]);
    expect(stderr).toContain("The download is damaged, so nothing was installed.");
    expect(exitCode).toBe(1);
    expect(await installedVersion()).toBe(version);
  });

  test.skipIf(process.getuid?.() === 0)("/ update names a folder that cannot be written", async () => {
    await github.publish("9.9.9");
    await chmod(bin, 0o555);
    expect((await run(["update"])).stderr).toContain(`slash cannot write in ${bin}, so it did not update.`);
  });

  test("pipes, one-shot runs and help ask for no release", async () => {
    await github.publish("9.9.9");
    expect((await run(["hello"])).stdout).toBe("seen: hello\n");
    await run(["help"]);
    const once = chat({}, ["--once", "hello"]);
    await once.shows("seen: hello");
    expect(await once.child.exited).toBe(0);
    expect(github.asked).toEqual([]);
  });

  test("a chat installs a newer version and says so, and the next launch is that version", async () => {
    await github.publish("9.9.9");
    const session = chat();
    await session.shows("v9.9.9 ready · next launch");
    session.type("still here\r");
    await atPrompt(session, "seen: still here");
    await close(session);
    expect(await installedVersion()).toBe("9.9.9");
  });

  test("with tell, a chat only says that a newer version is out", async () => {
    await save({ updates: "tell" });
    await github.publish("9.9.9");
    const session = chat();
    await session.shows("v9.9.9 is out · / update");
    await close(session);
    expect(await installedVersion()).toBe(version);
  });

  test("with off, a chat asks for no release", async () => {
    await save({ updates: "off" });
    await github.publish("9.9.9");
    const session = chat();
    await session.shows("Ask anything");
    session.type("hello\r");
    await atPrompt(session, "seen: hello");
    await close(session);
    expect(github.asked).toEqual([]);
  });

  test("closing a chat stops its download and removes the temporary files", async () => {
    await github.publish("9.9.9", { stalls: true });
    const session = chat();
    await session.shows("Ask anything");
    await until(async () => (await readdir(bin)).length > 1 || undefined);
    await close(session);
    expect(await readdir(bin)).toEqual(["slash"]);
    expect(await installedVersion()).toBe(version);
  });

  test("an open chat keeps starting its own version after the program was replaced", async () => {
    await save({ updates: "off" });
    await github.publish("9.9.9");
    const session = chat();
    await session.shows("Ask anything");
    session.type("/update\r");
    await atPrompt(session, "slash 9.9.9 is installed. The next / uses it.");
    session.type("/new\r");
    await atPrompt(session, "installed[\\s\\S]*alpha/small");
    session.type("after the update\r");
    await atPrompt(session, "seen: after the update");
    expect(session.screen()).not.toContain("did not start");
    await close(session);
    expect(await readFile(path, "utf8")).toBe(printing("9.9.9"));
    expect((await readdir(join(project.home, "programs"))).sort()).toEqual([version, "locks"].sort());
  });

  const keptInode = async () => (await stat(join(project.home, "programs", version, "slash"))).ino;

  test("a chat keeps its program, and still starts it after install.sh replaced it", async () => {
    await save({ updates: "off" });
    const program = (await stat(path)).ino;
    const session = chat();
    await session.shows("Ask anything");
    expect(await keptInode()).toBe(program);
    await Bun.write(`${path}.new`, printing("9.9.9"));
    await chmod(`${path}.new`, 0o755);
    await rename(`${path}.new`, path);
    session.type("/new\r");
    await atPrompt(session, "new sess");
    session.type("after the install\r");
    await atPrompt(session, "seen: after the install");
    expect(session.screen()).not.toContain("did not start");
    await close(session);
  });

  test("a background run keeps its program", async () => {
    const program = (await stat(path)).ino;
    expect((await run(["-b", "go"])).exitCode).toBe(0);
    expect(await keptInode()).toBe(program);
  });

  test("updates is a setting with three values", async () => {
    expect((await run(["settings", "updates"])).stdout).toBe("updates\tautomatic\n");
    expect((await run(["settings", "updates", "tell"])).stderr).toBe("updates: tell\n");
    expect((await run(["settings", "updates", "often"])).stderr).toContain(
      "updates is one of automatic, tell, off, not often.",
    );
    expect(await project.read("settings.json")).toEqual({ updates: "tell" });
  });

  test("/ settings offers the three values as a list", async () => {
    await mkdir(project.home, { recursive: true });
    const session = chat({}, ["settings"]);
    await session.shows("Updates");
    session.type("\x1b[A");
    await session.shows("automatic installs a new version");
    session.type("\r");
    await session.shows("esc cancel");
    session.type("\x1b[B\x1b[B\r");
    await until(async () => (await project.read("settings.json").catch(() => undefined))?.updates);
    session.type("\x1b");
    expect(await session.child.exited).toBe(0);
    expect(await project.read("settings.json")).toEqual({ updates: "off" });
  });
});
