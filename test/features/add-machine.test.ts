import { restoreEnv } from "~test/support/restore-env.ts";
import { afterAll, afterEach, beforeAll, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { testConnection } from "~/machines/connections.ts";
import { shown } from "~test/support/open-task.ts";
import { createProject, finished } from "~test/support/project.ts";
import { startSshd } from "~test/support/sshd.ts";
import { startInTerminal } from "~test/support/terminal.ts";

setDefaultTimeout(30_000);

const cli = join(import.meta.dir, "../support/machines-cli.ts");

let sshd: Awaited<ReturnType<typeof startSshd>>;
let project: Awaited<ReturnType<typeof createProject>>;
const before = process.env.SLASH_SSH_CONFIG;

beforeAll(async () => {
  sshd = await startSshd();
  process.env.SLASH_SSH_CONFIG = sshd.config;
});
afterAll(async () => {
  restoreEnv("SLASH_SSH_CONFIG", before);
  await sshd.stop();
});
beforeEach(async () => {
  project = await createProject({ command: [process.execPath, cli] });
  await project.save({ asksBeforeRisky: false });
});
afterEach(() => project.remove());

type Calls = [string, object][][];
type Run = ReturnType<typeof startInTerminal>;

const add = (args: object): [string, object][] => [["add_machine", args]];
const save = (...machines: object[]) => writeFile(join(project.home, "machines.json"), JSON.stringify({ machines }));
const saved = () => project.read("machines.json").catch(() => ({ machines: [] }));
const results = async () => JSON.parse(await readFile(join(project.folder, "results.json"), "utf8")) as string[];
const start = (calls: Calls) => startInTerminal(project, ["go"], { FAUX_CALLS: JSON.stringify(calls) });

const DOWN = "\u001b[B";

async function choose(run: Run, host: string, keys: string) {
  await shown(run, new RegExp(`Host +${host}[\\s\\S]*enter choose`));
  run.type(keys);
}

async function ended(run: Run) {
  expect(await run.child.exited).toBe(0);
  return run.display();
}

async function unattended(calls: Calls) {
  const env = { ...project.env("report"), FAUX_CALLS: JSON.stringify(calls) };
  const child = Bun.spawn([...project.command, "go"], {
    cwd: project.folder,
    env,
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  const { exitCode, stderr } = await finished(child);
  expect(exitCode).toBe(0);
  return stderr;
}

test("a yes shows the form first, then tests the connection and saves the machine", async () => {
  const run = start([add({ host: "alpha", name: "johnny" })]);
  await shown(run, /enter choose/);
  const form = run.display();
  expect(form).toContain(
    [
      "⚠ Add this machine?",
      "  Host    alpha",
      "  Name    johnny",
      "  Folder  home folder",
      "  › Add it · a normal machine",
      "    Add it as production · asks you before each command and change",
      "    Add it as production, auto · a small model checks commands, and asks when unsure",
      "    Don't add it",
      "    Something else",
    ].join("\n"),
  );
  expect(form).toContain("Adding a machine johnny · alpha");
  expect(await saved()).toEqual({ machines: [] });
  run.type("\r");
  expect(await ended(run)).toContain("Added the machine johnny · alpha");
  expect(await saved()).toEqual({ machines: [{ host: "alpha", name: "johnny" }] });
});

test.each([
  ["production", DOWN, { production: true }],
  ["production, auto", `${DOWN}${DOWN}`, { production: true, auto: true }],
])("the choice %s saves that mark, with the start folder", async (_name, keys, mark) => {
  const run = start([add({ host: "alpha", folder: project.root })]);
  await choose(run, "alpha", `${keys}\r`);
  await ended(run);
  expect(await saved()).toEqual({ machines: [{ host: "alpha", folder: project.root, ...mark }] });
});

test.each([
  ["a no", `${DOWN}${DOWN}${DOWN}\r`],
  ["no answer", "\u001b"],
])("%s saves nothing and tells the agent not to ask again", async (_name, keys) => {
  const run = start([add({ host: "shut", name: "johnny" })]);
  await choose(run, "shut", keys);
  expect(await ended(run)).toContain("Didn't add johnny · shut");
  expect((await results())[0]).toBe("The user did not agree, so no machine was saved. Do not ask again.");
  expect(await saved()).toEqual({ machines: [] });
});

test("something else saves nothing, and the agent can call again with the correction", async () => {
  const run = start([add({ host: "beta", name: "johnny" }), add({ host: "alpha", name: "johnny" })]);
  await choose(run, "beta", `${DOWN}${DOWN}${DOWN}${DOWN}\r`);
  await shown(run, /Something else:/);
  run.type("the host is alpha\r");
  await choose(run, "alpha", "\r");
  await ended(run);
  expect((await results())[0]).toBe("No machine was saved. The user wrote: the host is alpha");
  expect(await saved()).toEqual({ machines: [{ host: "alpha", name: "johnny" }] });
});

test("a connection that fails saves nothing and says why", async () => {
  const run = start([add({ host: "shut" })]);
  await choose(run, "shut", "\r");
  await ended(run);
  expect((await results())[0]).toContain("shut refused the login. Only keys and agents work");
  expect(await saved()).toEqual({ machines: [] });
});

test("an abort ends the connection test", async () => {
  const startedAt = Date.now();
  await expect(testConnection({ host: "stuck" }, AbortSignal.timeout(200))).rejects.toThrow("timed out");
  expect(Date.now() - startedAt).toBeLessThan(4000);
});

test("without a person nothing is asked and nothing is saved", async () => {
  await unattended([add({ host: "alpha" })]);
  expect((await results())[0]).toContain("Nobody can confirm here");
  expect(await saved()).toEqual({ machines: [] });
});

test("a name that is already used is an error without a question", async () => {
  await save({ host: "beta", name: "johnny" });
  const screen = await ended(start([add({ host: "alpha", name: "johnny" })]));
  expect((await results())[0]).toContain("There is already a machine johnny");
  expect(screen).not.toContain("Add this machine?");
});

test("with a machine saved before, the new one works at once", async () => {
  await save({ host: "beta" });
  const run = start([
    add({ host: "alpha", name: "johnny", folder: project.root }),
    [["bash", { machine: "johnny", command: "pwd" }]],
  ]);
  await choose(run, "alpha", "\r");
  await ended(run);
  const [added, ran] = await results();
  expect(added).toContain("It works at once");
  expect(ran).toBe(`${project.root}\n`);
});

test("the first machine added in a chat is known to the next message", async () => {
  const env = {
    FAUX_CALLS: JSON.stringify([add({ host: "alpha", name: "johnny" })]),
    FAUX_THEN_GIVEN: "1",
  };
  const chat = startInTerminal(project, ["-i"], env);
  await shown(chat, /Ask anything/);
  chat.type("add it\r");
  await choose(chat, "alpha", "\r");
  await shown(chat, /CPU[\s\S]*› Ask anything\s*$/);
  expect((await results())[0]).toContain("They can from the next message of the user");
  chat.type("hello\r");
  await shown(chat, /Noted\./);
  const { prompt, tools } = JSON.parse(await readFile(join(project.folder, "given.json"), "utf8"));
  expect(prompt).toContain("- johnny");
  const bash = tools.find((tool: { name: string }) => tool.name === "bash");
  expect(Object.keys(bash.parameters.properties)).toContain("machine");
  chat.child.kill("SIGKILL");
});

const told = async () => JSON.parse(await readFile(join(project.folder, "given.json"), "utf8")).prompt as string;

const waitsForGo = "for i in $(seq 400); do [ -f go ] && break; sleep 0.05; done; [ -f go ] && touch finished";

test("a running command survives the first machine, which is known once the command has ended", async () => {
  const calls = [[["bash", { command: waitsForGo, background: true }]], add({ host: "alpha", name: "johnny" })];
  const chat = startInTerminal(project, ["-i"], { FAUX_CALLS: JSON.stringify(calls), FAUX_THEN_GIVEN: "2" });
  await shown(chat, /Ask anything/);
  chat.type("add it\r");
  await choose(chat, "alpha", "\r");
  await shown(chat, /CPU[\s\S]*› Ask anything\s+1 command/);
  chat.type("hel");
  await shown(chat, /› hel\s+1 command/);
  await writeFile(join(project.folder, "go"), "");
  await shown(chat, /Noted\.[\s\S]*CPU[\s\S]*› hel\s*$/);
  expect(await Bun.file(join(project.folder, "finished")).exists()).toBe(true);
  expect(await told()).not.toContain("- johnny");
  chat.type("lo\r");
  await shown(chat, /› hello[\s\S]*Noted\./);
  expect(await told()).toContain("- johnny");
  chat.child.kill("SIGKILL");
});

test("with a machine saved before, the chat is not reopened", async () => {
  await save({ host: "beta" });
  const env = { FAUX_CALLS: JSON.stringify([add({ host: "alpha", name: "johnny" })]), FAUX_THEN_GIVEN: "1" };
  const chat = startInTerminal(project, ["-i"], env);
  await shown(chat, /Ask anything/);
  chat.type("add it\r");
  await choose(chat, "alpha", "\r");
  await shown(chat, /CPU[\s\S]*› Ask anything\s*$/);
  chat.type("hello\r");
  await shown(chat, /Noted\./);
  expect(await told()).toContain("- beta");
  expect(await told()).not.toContain("- johnny");
  chat.child.kill("SIGKILL");
});

test("the next run knows the first machine", async () => {
  const run = start([add({ host: "alpha" })]);
  await choose(run, "alpha", "\r");
  await ended(run);
  await unattended([]);
  const { prompt } = JSON.parse(await readFile(join(project.folder, "given.json"), "utf8"));
  expect(prompt).toContain("- alpha");
});

test("control characters from the model are refused without a question, and do not reach the screen", async () => {
  const run = start([add({ host: "eve\u001b[41m@alpha", folder: "/tmp\n\u001b[2Jgone" })]);
  const screen = await ended(run);
  expect(screen).toContain("Couldn't add the machine eve@alpha");
  expect(screen).not.toContain("Add this machine?");
  expect(await results()).toEqual([expect.stringContaining("no control characters")]);
  expect(run.raw()).not.toContain("\u001b[41m");
  expect(run.raw()).not.toContain("\u001b[2Jgone");
});
