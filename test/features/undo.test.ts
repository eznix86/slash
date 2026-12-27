import { afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createProject, finished } from "~test/support/project.ts";
import { startInTerminal } from "~test/support/terminal.ts";

setDefaultTimeout(30_000);

const cli = join(import.meta.dir, "..", "support", "undo-cli.ts");

let project: Awaited<ReturnType<typeof createProject>>;
beforeEach(async () => {
  project = await createProject({ command: [process.execPath, cli] });
  await slash("heard", ["settings", "risky-actions", "off"]);
});
afterEach(() => project.remove());

const file = (name: string) => readFile(join(project.folder, name), "utf8");
const put = (name: string, content: string) => writeFile(join(project.folder, name), content);
const there = (name: string) => Bun.file(join(project.folder, name)).exists();

function slash(script: string, args: string[], env: Record<string, string> = {}) {
  const child = Bun.spawn([...project.command, ...args], {
    cwd: project.folder,
    env: { ...project.env(script), ...env },
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  return finished(child);
}

const change = (command: string, args = ["change it"], script = "shell") => slash(script, args, { CHANGE: command });

test("without a terminal / undo prints the list and changes nothing, --yes does it", async () => {
  await put("a.txt", "before\n");
  expect((await change("echo after > a.txt; echo new > b.txt")).exitCode).toBe(0);

  const list = await slash("heard", ["undo"]);
  expect(list.stdout).toContain("Undo the last run · just now · change it\n");
  expect(list.stdout).toContain("changed\ta.txt\t+1 -1\ncreated\tb.txt\t+1\n/ undo --yes puts these back\n");
  expect(await file("a.txt")).toBe("after\n");

  const done = await slash("heard", ["undo", "--yes"]);
  expect(done.stdout).toStartWith("Put 2 files back");
  expect(done.stdout).toContain("That was the run of just now: change it\n");
  expect(done.stdout).toMatch(/\nWhat was there is kept for 30 days in \S+\/undo\/kept\/[\dT-]+\n/);
  expect(await file("a.txt")).toBe("before\n");
  expect(await there("b.txt")).toBe(false);

  expect((await slash("heard", ["undo", "back", "--yes"])).stdout).toStartWith("Put 2 files back");
  expect(await file("a.txt")).toBe("after\n");
});

test("--older goes past a last run whose files were changed since", async () => {
  await change("echo one > a.txt");
  await change("echo two > b.txt");
  await put("b.txt", "mine\n");

  expect((await slash("heard", ["undo"])).stdout).toContain("/ undo --yes --older goes to the run before\n");
  expect((await slash("heard", ["undo", "--yes"])).stdout).toContain("/ undo --yes --older goes to the run before\n");
  expect((await slash("heard", ["undo", "--yes", "--older"])).stdout).toStartWith("Put 1 file back");
  expect([await there("a.txt"), await file("b.txt")]).toEqual([false, "mine\n"]);
});

test("the agent hears of the undo with the next message, once", async () => {
  await change("echo new > b.txt");
  await slash("heard", ["undo", "--yes"]);

  const next = JSON.parse((await slash("heard", ["go on"])).stdout) as string[];
  expect(next.at(-2)).toStartWith("The user undid your changes to these files: b.txt.");
  const later = JSON.parse((await slash("heard", ["and now"])).stdout) as string[];
  expect(later.filter((message) => message.startsWith("The user undid"))).toHaveLength(1);
});

test("what a worker subagent changes belongs to the run", async () => {
  await put("a.txt", "before\n");
  expect((await change("echo after > a.txt", ["delegate"], "worker")).exitCode).toBe(0);
  await slash("heard", ["undo", "--yes"]);

  expect(await file("a.txt")).toBe("before\n");
});

test("in the home folder only what write and edit touched is kept", async () => {
  const home = { HOME: project.folder };
  await slash("write", ["write it"], home);
  await slash("shell", ["change it"], { ...home, CHANGE: "echo x > by-command.txt" });

  const list = await slash("heard", ["undo"], home);
  expect(list.stdout).toContain("created\twritten.txt\t+1\n");
  expect(list.stdout).toContain("Only files changed with write and edit are kept here");
  expect(list.stdout).not.toContain("by-command");
});

test("in the global conversation only what write and edit touched is kept", async () => {
  await slash("write", ["g", "write it"]);

  expect((await slash("heard", ["g", "undo"])).stdout).toContain("created\twritten.txt");
  expect((await slash("heard", ["undo"])).stdout).toContain("Nothing to undo");
});

test("without git the run goes on and / undo says why there is nothing", async () => {
  const bare = { PATH: "/nowhere" };
  expect((await slash("write", ["write it"], bare)).exitCode).toBe(0);
  expect(await file("written.txt")).toBe("from the tool\n");

  const undo = await slash("heard", ["undo"], bare);
  expect(undo.stderr).toContain("git is not installed");
  expect(undo.exitCode).toBe(1);
});

test("in a chat /undo lists the files, enter puts them back and r offers to take it back", async () => {
  await put("a.txt", "before\n");
  const chat = startInTerminal(project, ["-i", "change it"], { FAUX_SCRIPT: "shell", CHANGE: "echo after > a.txt" });
  await chat.shows("Done with it.");
  await chat.shows("›", 2);
  chat.type("/undo\r");
  await chat.shows("enter puts 1 file back");
  expect(chat.screen()).toContain("changed  a.txt");
  chat.type("\r");
  await chat.shows("Put 1 file back");
  expect(await file("a.txt")).toBe("before\n");

  chat.type("/undo\r");
  await chat.shows("r takes back your last undo");
  chat.type("r");
  await chat.shows("Take back the last undo");
  chat.type("\r");
  await chat.shows("Put 1 file back", 2);
  expect(await file("a.txt")).toBe("after\n");
  chat.type("\x04");
  await chat.child.exited;
});

test("a damaged undo store does not stop a run", async () => {
  await change("echo new > b.txt");
  const [history] = [...new Bun.Glob("*/undo/history.json").scanSync(project.home)];
  await writeFile(join(project.home, history!), "{");

  const next = await slash("heard", ["go on"]);
  expect(next.exitCode).toBe(0);
  expect(next.stdout).toContain("go on");
});

test("/ g undo in a project says that only write and edit are kept", async () => {
  await slash("write", ["g", "write it"]);

  expect((await slash("heard", ["g", "undo"])).stdout).toContain(
    "Only files changed with write and edit are kept here",
  );
});

test("a hint of / g undo names the global conversation and the direction", async () => {
  await slash("write", ["g", "write it"]);
  expect((await slash("heard", ["g", "undo", "--yes"])).stdout).toContain("/ g undo again goes one run further back");

  const working = slash("shell", ["g", "wait"], { CHANGE: "while [ ! -f go ]; do sleep 0.05; done" });
  let listed = "";
  while (!listed.includes("still working")) listed = (await slash("heard", ["g", "undo", "back"])).stdout;
  expect(listed).toContain("run / g undo back again when it has ended");
  await put("go", "");
  await working;
});
