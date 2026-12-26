import { afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createProject, readUntil } from "~test/support/project.ts";
import { startInTerminal } from "~test/support/terminal.ts";

setDefaultTimeout(30_000);

let project: Awaited<ReturnType<typeof createProject>>;
beforeEach(async () => {
  project = await createProject();
});
afterEach(() => project.remove());

const rules = (text: string, folder = project.folder) => writeFile(join(folder, "AGENTS.md"), `${text}\n`);

async function received(args: string[]) {
  const { stdout, stderr, exitCode } = await project.run("system", args);
  expect(exitCode).toBe(0);
  return { stderr, system: JSON.parse(stdout) as Record<string, string>[] };
}

test("the provider receives the workspace text, the home file, then the project files", async () => {
  const inner = join(project.folder, "inner");
  await mkdir(join(project.folder, ".git"));
  await mkdir(inner);
  await rules("marker-above", project.root);
  await rules("marker-home", project.home);
  await rules("marker-repository");
  await rules("marker-inner", inner);
  const { stdout } = await project.run("system", ["go"], inner);
  const [first] = JSON.parse(stdout) as Record<string, string>[];
  const text = Object.values(first ?? {}).join("\n\n");
  expect(text.match(/You are a coding agent|marker-\w+/g)).toEqual([
    "You are a coding agent",
    "marker-home",
    "marker-repository",
    "marker-inner",
  ]);
  expect(text).toContain(`<file path="${join(inner, "AGENTS.md")}">`);
});

test("unchanged files add nothing to the transcript of a continued session", async () => {
  await rules("marker-one");
  const first = await received(["first"]);
  const second = await received(["second"]);
  expect(second.system).toEqual(first.system);
  expect(second.system).toHaveLength(1);
});

test("an edit applies to the next message of a continued session, and a removed file leaves", async () => {
  await rules("marker-one");
  await received(["first"]);
  await rules("marker-two");
  const edited = await received(["second"]);
  expect(edited.system).toHaveLength(2);
  expect(JSON.stringify(edited.system[1])).toContain("marker-two");
  await rules("");
  const emptied = await received(["third"]);
  expect(Object.values(emptied.system.at(-1) ?? {})).toEqual([null as never]);
});

test("an edit applies to the next message inside a chat", async () => {
  await rules("marker-one");
  const chat = startInTerminal(project, ["-i"], { FAUX_SCRIPT: "markers" });
  await chat.shows("Ask anything");
  chat.type("first\r");
  await chat.shows("rules: marker-one");
  await chat.shows("Ask anything", 2);
  await rules("marker-two");
  chat.type("second\r");
  await chat.shows("rules: marker-two");
  await chat.shows("Ask anything", 3);
  chat.type("\r");
  expect(await chat.child.exited).toBe(0);
});

test("a resumed run gets the files as they are now", async () => {
  await rules("marker-before");
  const child = project.start("hang", ["first"]);
  await readUntil(child.stderr, "model called");
  child.kill("SIGKILL");
  await child.exited;
  await rules("marker-after");
  const { stdout, exitCode } = await project.run("markers", ["second"]);
  expect(exitCode).toBe(0);
  expect(stdout).toBe("rules: marker-after\nrules: marker-after\n");
});

test("a file that cannot be read warns once in a run of several requests, and the run goes on", async () => {
  await mkdir(join(project.folder, "AGENTS.md"));
  const { stderr, exitCode } = await project.run("command", ["go"]);
  expect(exitCode).toBe(0);
  expect(stderr.split(`warning: Cannot read ${join(project.folder, "AGENTS.md")}`)).toHaveLength(2);
});

test("in the folder of the program its file is given once", async () => {
  await rules("marker-home", project.home);
  const { stdout } = await project.run("system", ["go"], project.home);
  expect(stdout.match(/marker-home/g)).toHaveLength(1);
});
